"use client";

import React, { useState, useRef, useEffect } from "react";
import { Camera, Keyboard, Flashlight, X } from "lucide-react";
import { attachWedgeListener, createDebounceGuard, playScanBeep } from "@/lib/scanner";

export function ScannerBar({
  onScan,
  placeholder = "Scan QR/Barcode or type SKU / INV:P:...",
  rapidMode = false,
}: {
  onScan: (raw: string) => void;
  placeholder?: string;
  rapidMode?: boolean;
}) {
  const [value, setValue] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const guardRef = useRef(createDebounceGuard(1500));

  const emitCode = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!guardRef.current(clean, rapidMode)) return;
    playScanBeep(true);
    onScan(clean);
  };

  // Attach hardware USB/Bluetooth HID keyboard-wedge burst listener
  useEffect(() => {
    return attachWedgeListener((code) => emitCode(code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rapidMode, onScan]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
    setTorchOn(false);
  };

  // Release camera tracks immediately on blur/unmount/visibilitychange (FR-QR-02)
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) stopCamera();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      stopCamera();
    };
  }, []);

  const openCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera not available. Use manual input or USB/BT wedge scanner.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);

      // Progressive enhancement: native BarcodeDetector if available
      const win = window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => {
          detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
        };
      };
      if (win.BarcodeDetector) {
        const detector = new win.BarcodeDetector({
          formats: ["qr_code", "ean_13", "ean_8", "upc_a", "code_128"],
        });
        const tick = async () => {
          if (!streamRef.current || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0]?.rawValue) {
              emitCode(codes[0].rawValue);
            }
          } catch {
            // Ignore frame decode errors
          }
          if (streamRef.current) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      } else {
        setCameraError(
          "Native BarcodeDetector unavailable in this browser. Type/scan via wedge input or Chrome Android."
        );
      }
    } catch {
      setCameraError("Camera permission denied. Use manual search or wedge scanner.");
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setCameraError("Flashlight torch not supported on this device.");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    emitCode(value);
    setValue("");
  };

  return (
    <div className="space-y-2">
      <form onSubmit={handleSubmit} className="flex gap-2">
        <div className="relative flex-1">
          <Keyboard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm shadow-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
        >
          Scan
        </button>
        <button
          type="button"
          onClick={cameraOpen ? stopCamera : openCamera}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium ${
            cameraOpen
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
          title="Toggle rear camera scanner"
        >
          {cameraOpen ? <X className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
          <span className="hidden sm:inline">{cameraOpen ? "Stop" : "Camera"}</span>
        </button>
      </form>

      {cameraError && (
        <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800">
          {cameraError}
        </p>
      )}

      {cameraOpen && (
        <div className="relative overflow-hidden rounded-xl bg-slate-900 border border-slate-700">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-48 w-full object-cover"
          />
          <button
            type="button"
            onClick={toggleTorch}
            className={`absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              torchOn ? "bg-amber-400 text-slate-900" : "bg-slate-900/70 text-white"
            }`}
          >
            <Flashlight className="h-3.5 w-3.5" />
            Torch
          </button>
        </div>
      )}
    </div>
  );
}
