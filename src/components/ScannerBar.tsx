"use client";

import React, { useState, useRef, useEffect } from "react";
import jsQR from "jsqr";
import { Camera, Keyboard, Flashlight, X, ImageUp } from "lucide-react";
import { attachWedgeListener, createDebounceGuard, playScanBeep } from "@/lib/scanner";

type NativeBarcodeDetector = {
  detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
};

function createNativeDetector(): NativeBarcodeDetector | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => NativeBarcodeDetector;
  };
  if (!win.BarcodeDetector) return null;
  try {
    return new win.BarcodeDetector({
      formats: ["qr_code", "ean_13", "ean_8", "upc_a", "code_128"],
    });
  } catch {
    return null;
  }
}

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
  const [decoderLabel, setDecoderLabel] = useState<string>("");

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const guardRef = useRef(createDebounceGuard(1500));

  const emitCode = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!guardRef.current(clean, rapidMode)) return;
    playScanBeep(true);
    onScan(clean);
  };

  // Hardware USB/Bluetooth HID keyboard-wedge burst listener
  useEffect(() => {
    return attachWedgeListener((code) => emitCode(code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rapidMode, onScan]);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
    setTorchOn(false);
    setDecoderLabel("");
  };

  // Release camera tracks immediately on blur/unmount/visibilitychange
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

  const decodeCanvasWithJsQr = (canvas: HTMLCanvasElement): string | null => {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: "dontInvert",
    });
    return hit?.data || null;
  };

  const openCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Live camera isn't supported here. Use the Photo button or type the code.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      streamRef.current = stream;
      setCameraOpen(true);

      const nativeDetector = createNativeDetector();
      setDecoderLabel(nativeDetector ? "QR + Barcode" : "QR Camera (jsQR)");

      setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.play().catch(() => {});

        const tick = async () => {
          if (!streamRef.current || !videoRef.current) return;
          const v = videoRef.current;

          if (v.readyState >= 2 && v.videoWidth > 0) {
            try {
              if (nativeDetector) {
                const codes = await nativeDetector.detect(v);
                if (codes.length > 0 && codes[0]?.rawValue) {
                  emitCode(codes[0].rawValue);
                }
              } else {
                // Universal cross-browser fallback using jsQR (works on iPhone Safari & Desktop!)
                const canvas = canvasRef.current || document.createElement("canvas");
                canvasRef.current = canvas;
                const scale = Math.min(1, 640 / v.videoWidth);
                canvas.width = Math.round(v.videoWidth * scale);
                canvas.height = Math.round(v.videoHeight * scale);
                const ctx = canvas.getContext("2d", { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                  const hit = decodeCanvasWithJsQr(canvas);
                  if (hit) emitCode(hit);
                }
              }
            } catch {
              // Ignore single-frame decode errors
            }
          }
          if (streamRef.current) {
            rafRef.current = requestAnimationFrame(tick);
          }
        };
        rafRef.current = requestAnimationFrame(tick);
      }, 60);
    } catch {
      setCameraError("Camera permission blocked. Allow camera access, tap Photo, or type the code.");
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setCameraError(null);

    try {
      const bitmap = await createImageBitmap(file);
      const nativeDetector = createNativeDetector();
      if (nativeDetector) {
        const codes = await nativeDetector.detect(bitmap);
        if (codes.length > 0 && codes[0]?.rawValue) {
          emitCode(codes[0].rawValue);
          return;
        }
      }
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1024 / bitmap.width);
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const hit = decodeCanvasWithJsQr(canvas);
        if (hit) {
          emitCode(hit);
          return;
        }
      }
      setCameraError("No QR code found in that photo. Move closer and ensure good lighting.");
    } catch {
      setCameraError("Could not read that image. Try taking a clearer photo.");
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
            className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm shadow-xs focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-sky-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
        >
          Add
        </button>
        <button
          type="button"
          onClick={cameraOpen ? stopCamera : openCamera}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium ${
            cameraOpen
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
          title="Scan with rear camera"
        >
          {cameraOpen ? <X className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
          <span className="hidden sm:inline">{cameraOpen ? "Stop" : "Scan"}</span>
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
          title="Scan QR from a photo"
        >
          <ImageUp className="h-4 w-4" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handlePhotoUpload}
          className="hidden"
        />
      </form>

      {cameraError && (
        <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800">
          {cameraError}
        </p>
      )}

      {cameraOpen && (
        <div className="relative overflow-hidden rounded-2xl bg-slate-900 border border-slate-700">
          <video
            ref={videoRef}
            playsInline
            muted
            className="h-56 w-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-36 w-36 rounded-2xl border-2 border-sky-400/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
          </div>
          {decoderLabel && (
            <span className="absolute left-3 top-3 rounded-lg bg-slate-900/75 px-2.5 py-1 text-[10px] font-semibold text-sky-300">
              {decoderLabel}
            </span>
          )}
          <button
            type="button"
            onClick={toggleTorch}
            className={`absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold min-h-0 ${
              torchOn ? "bg-amber-400 text-slate-900" : "bg-slate-900/75 text-white"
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
