import React, { useEffect, useRef, useState } from 'react';
import { X, Loader2, ZoomIn, ZoomOut, Move } from 'lucide-react';

// Lets an admin choose which part of an image becomes the banner. The frame
// has the banner's exact shape; the image is dragged and zoomed behind it and
// always covers the frame. Apply hands back that part as a JPEG of exactly
// size.width x size.height, so the home page shows it without any trimming
// or blurred sides. `overlay` is drawn over the frame (the dashed guides).
const BannerCropper = ({ src, size, title, overlay, onCancel, onApply }) => {
    const frameRef = useRef(null);
    const dragRef = useRef(null);
    const [img, setImg] = useState(null);
    const [error, setError] = useState('');
    const [frameW, setFrameW] = useState(0);
    const [zoom, setZoom] = useState(1);
    // Point of the image (in its own pixels) shown at the middle of the frame.
    const [center, setCenter] = useState(null);
    const [busy, setBusy] = useState(false);

    // Loaded with CORS so the canvas can export it (Cloudinary allows this).
    useEffect(() => {
        let cancelled = false;
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => { if (!cancelled) setImg(image); };
        image.onerror = () => { if (!cancelled) setError('Could not load this image for adjusting.'); };
        image.src = src;
        return () => { cancelled = true; };
    }, [src]);

    useEffect(() => {
        const frame = frameRef.current;
        if (!frame) return undefined;
        const observer = new ResizeObserver(([entry]) => setFrameW(entry.contentRect.width));
        observer.observe(frame);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [busy, onCancel]);

    const ready = Boolean(img) && frameW > 0;
    const frameH = (frameW * size.height) / size.width;
    // zoom 1 = the smallest size that still covers the whole frame (no gaps).
    // Below 1 the whole image fits inside the frame, with blurred sides.
    const coverScale = ready ? Math.max(frameW / img.naturalWidth, frameH / img.naturalHeight) : 1;
    const fitScale = ready ? Math.min(frameW / img.naturalWidth, frameH / img.naturalHeight) : 1;
    const minZoom = ready ? Math.min(1, fitScale / coverScale) : 1;
    const zoomValue = Math.max(zoom, minZoom);
    const scale = coverScale * zoomValue;

    // Keep the image and frame overlapping sensibly, whatever the drag or zoom:
    // when the image is bigger than the frame it always covers it; when it is
    // smaller (zoomed out) it stays fully inside the frame.
    const clampAxis = (value, half, size) => {
        const lo = half;
        const hi = size - half;
        return Math.min(Math.max(value, Math.min(lo, hi)), Math.max(lo, hi));
    };
    const clamp = (point) => ({
        x: clampAxis(point.x, frameW / 2 / scale, img.naturalWidth),
        y: clampAxis(point.y, frameH / 2 / scale, img.naturalHeight),
    });
    const c = ready ? clamp(center ?? { x: img.naturalWidth / 2, y: img.naturalHeight / 2 }) : null;

    const onPointerDown = (e) => {
        if (!ready) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { startX: e.clientX, startY: e.clientY, from: c };
    };
    const onPointerMove = (e) => {
        const drag = dragRef.current;
        if (!drag) return;
        setCenter(clamp({
            x: drag.from.x - (e.clientX - drag.startX) / scale,
            y: drag.from.y - (e.clientY - drag.startY) / scale,
        }));
    };
    const onPointerUp = () => { dragRef.current = null; };

    const apply = () => {
        if (!ready) return;
        const k = size.width / frameW; // frame pixels -> output pixels
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        // Blurred copy behind, so zoomed-out images have no empty sides.
        const bg = Math.max(size.width / img.naturalWidth, size.height / img.naturalHeight) * 1.1;
        ctx.save();
        ctx.filter = 'blur(24px)';
        ctx.drawImage(
            img,
            (size.width - img.naturalWidth * bg) / 2,
            (size.height - img.naturalHeight * bg) / 2,
            img.naturalWidth * bg,
            img.naturalHeight * bg,
        );
        ctx.restore();
        ctx.drawImage(
            img,
            (frameW / 2 - c.x * scale) * k,
            (frameH / 2 - c.y * scale) * k,
            img.naturalWidth * scale * k,
            img.naturalHeight * scale * k,
        );
        setBusy(true);
        try {
            canvas.toBlob((blob) => {
                setBusy(false);
                if (blob) onApply(blob);
                else setError('Could not create the adjusted image.');
            }, 'image/jpeg', 0.92);
        } catch {
            setBusy(false);
            setError('This image cannot be adjusted here. Upload it again, then adjust.');
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onClick={() => !busy && onCancel()}>
            <div className="w-full max-w-5xl rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="mb-4 flex items-start justify-between gap-4">
                    <div>
                        <h3 className="text-xl font-black text-gray-900">{title}</h3>
                        <p className="mt-1 text-sm text-gray-500">
                            Drag the image to move it. Zoom in to show less of it, or zoom out (or press "Fit whole image") to fit all of it in the banner, with blurred sides.
                            Saves as {size.width} × {size.height} px.
                        </p>
                    </div>
                    <button type="button" onClick={onCancel} disabled={busy} className="rounded-xl p-2 text-gray-400 hover:bg-gray-100 hover:text-black">
                        <X size={22} />
                    </button>
                </div>

                <div
                    ref={frameRef}
                    className={`relative w-full touch-none select-none overflow-hidden rounded-2xl bg-gray-100 ${ready ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    style={{ aspectRatio: `${size.width} / ${size.height}` }}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                >
                    {ready ? (
                        <>
                            <img
                                src={img.src}
                                alt=""
                                aria-hidden="true"
                                draggable={false}
                                className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
                            />
                            <img
                                src={img.src}
                                alt=""
                                draggable={false}
                                className="absolute max-w-none"
                                style={{
                                    width: img.naturalWidth * scale,
                                    height: img.naturalHeight * scale,
                                    left: frameW / 2 - c.x * scale,
                                    top: frameH / 2 - c.y * scale,
                                }}
                            />
                        </>
                    ) : !error && (
                        <div className="absolute inset-0 flex items-center justify-center">
                            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
                        </div>
                    )}
                    {ready && overlay}
                </div>

                {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}

                <div className="mt-5 flex flex-wrap items-center gap-4">
                    <div className="flex min-w-[240px] flex-1 items-center gap-3">
                        <ZoomOut size={18} className="shrink-0 text-gray-400" />
                        <input
                            type="range"
                            min={minZoom}
                            max="3"
                            step="0.01"
                            value={zoomValue}
                            onChange={(e) => setZoom(Number(e.target.value))}
                            disabled={!ready}
                            className="w-full accent-black"
                            aria-label="Zoom"
                        />
                        <ZoomIn size={18} className="shrink-0 text-gray-400" />
                    </div>
                    <button
                        type="button"
                        onClick={() => { setZoom(minZoom); setCenter(null); }}
                        disabled={!ready}
                        className="rounded-xl bg-gray-100 px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-200"
                    >
                        Fit whole image
                    </button>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-400">
                        <Move size={14} /> Drag to move
                    </span>
                    <div className="ml-auto flex gap-3">
                        <button type="button" onClick={onCancel} disabled={busy} className="rounded-xl bg-gray-100 px-5 py-3 font-bold text-gray-700 hover:bg-gray-200">
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={apply}
                            disabled={!ready || busy}
                            className="flex items-center gap-2 rounded-xl bg-black px-6 py-3 font-black text-white hover:bg-gray-900 disabled:opacity-50"
                        >
                            {busy && <Loader2 size={18} className="animate-spin" />}
                            Apply
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default BannerCropper;
