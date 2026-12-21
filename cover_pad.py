#!/usr/bin/env python3
"""Amplía carátulas cuadradas a 1078 × 1434 sin conexión.

Requiere Python 3.10+, Pillow y numpy.

    python cover_pad.py input.jpg -o output.png
    python cover_pad.py --input caratulas --output resultados --format jpg
    python cover_pad.py input.png -o output.png --darken 0.08 --desaturate 0.05
    python cover_pad.py input.jpg -o output.png --position bottom

Los valores de oscurecimiento y desaturación van de 0 a 1. Los ajustes
afectan únicamente a las bandas añadidas. Los archivos existentes se protegen
salvo que se indique --overwrite.
"""

from __future__ import annotations

import argparse
import math
import os
import sys
import tempfile
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Literal

import numpy as np
from PIL import Image, ImageCms, ImageEnhance, ImageFilter, ImageOps


SIDE = 1078
PAD = 178
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
Profile = ImageCms.ImageCmsProfile
ProfilePair = tuple[Profile, Profile]
Position = Literal["top", "center", "bottom"]


@dataclass(frozen=True)
class Settings:
    blur: float
    band: int
    blend: int
    darken: float
    desaturate: float
    quality: int
    overwrite: bool
    position: Position = "center"


def warn(message: str) -> None:
    print(f"Aviso: {message}", file=sys.stderr)


def convert_profile(
    image: Image.Image, source: Profile, target: Profile, mode: str
) -> Image.Image:
    """Convierte colores con LittleCMS, incluido en muchas distribuciones de Pillow."""
    try:
        return ImageCms.profileToProfile(image, source, target, outputMode=mode)
    except Exception as exc:
        raise ValueError(f"no se pudo convertir el perfil ICC: {exc}") from exc


def normalize_mode(image: Image.Image) -> Image.Image:
    """Conserva la transparencia de paletas y de imágenes con color transparente."""
    mode = image.mode
    transparent = "transparency" in image.info
    if mode == "1":
        return image.convert("LA" if transparent else "L")
    if mode == "P":
        return image.convert("RGBA" if transparent else "RGB")
    if mode == "RGB" and transparent:
        return image.convert("RGBA")
    if mode == "L" and transparent:
        return image.convert("LA")
    if mode in {"L", "LA", "RGB", "RGBA", "CMYK"}:
        return image.copy()
    raise ValueError(f"modo {mode!r} no admitido; convierta antes a RGB o escala de grises")


def load_cover(path: Path, fmt: str) -> tuple[Image.Image, bytes | None, ProfilePair | None]:
    """Carga, valida y escala la carátula. Devuelve también su perfil de salida."""
    with Image.open(path) as opened:
        if getattr(opened, "n_frames", 1) != 1:
            raise ValueError("las imágenes animadas o multipágina no son compatibles")
        icc = opened.info.get("icc_profile")
        image = normalize_mode(ImageOps.exif_transpose(opened))

    if image.width != image.height:
        raise ValueError(f"la entrada mide {image.width}×{image.height}; se requiere 1:1")

    if icc and (len(icc) < 128 or icc[36:40] != b"acsp"):
        raise ValueError("el perfil ICC incrustado no es válido")
    space = icc[16:20] if icc else None
    if space == b"RGB " and image.mode in {"L", "LA"}:
        image = image.convert("RGBA" if image.mode == "LA" else "RGB")
    allowed = {
        None: {"L", "LA", "RGB", "RGBA", "CMYK"},
        b"RGB ": {"RGB", "RGBA"},
        b"GRAY": {"L", "LA"},
        b"CMYK": {"CMYK"},
    }
    if space not in allowed or image.mode not in allowed[space]:
        raise ValueError("el espacio de color ICC no coincide con el modo de la imagen")

    if fmt == "jpg" and image.mode in {"LA", "RGBA"}:
        if image.getchannel("A").getextrema()[0] < 255:
            raise ValueError("JPEG no admite transparencia; utilice PNG")
        image = image.convert("L" if image.mode == "LA" else "RGB")

    image = image.resize((SIDE, SIDE), Image.Resampling.LANCZOS)
    cmyk_profiles = None
    if image.mode == "CMYK":
        if not icc:
            warn(f"{path.name}: CMYK sin ICC; la conversión a RGB es aproximada")
            image = image.convert("RGB")
        else:
            try:
                source = ImageCms.ImageCmsProfile(BytesIO(icc))
                srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
            except Exception as exc:
                raise ValueError(f"no se pudo abrir el perfil ICC: {exc}") from exc
            if fmt == "png":
                image = convert_profile(image, source, srgb, "RGB")
                icc = srgb.tobytes()
                warn(f"{path.name}: CMYK convertido a sRGB para PNG")
            else:
                cmyk_profiles = (source, srgb)
    return image, icc, cmyk_profiles


def rgb_preview(image: Image.Image, profiles: ProfilePair | None) -> Image.Image:
    """Crea una copia RGB para calcular las bandas sin modificar la carátula."""
    if image.mode == "CMYK" and profiles:
        source, srgb = profiles
        return convert_profile(image, source, srgb, "RGB")
    if image.mode in {"LA", "RGBA"}:
        rgba = image.convert("RGBA")
        small = np.asarray(rgba.resize((128, 128), Image.Resampling.BOX), dtype=np.float64)
        weights = small[..., 3:4]
        total = weights.sum()
        color = (small[..., :3] * weights).sum(axis=(0, 1)) / total if total else np.full(3, 128)
        matte = tuple(int(v) for v in np.rint(color)) + (255,)
        return Image.alpha_composite(Image.new("RGBA", rgba.size, matte), rgba).convert("RGB")
    return image.convert("RGB")


def reflected_blur(image: Image.Image, radius: float) -> Image.Image:
    """Desenfoca con padding reflejado en los cuatro lados para evitar bordes negros."""
    if radius == 0:
        return image.copy()
    pad = max(1, math.ceil(3 * radius))
    pixels = np.asarray(image)
    padded = np.pad(pixels, ((pad, pad), (pad, pad), (0, 0)), mode="reflect")
    blurred = Image.fromarray(padded).filter(ImageFilter.GaussianBlur(radius))
    return blurred.crop((pad, pad, pad + image.width, pad + image.height))


def make_band(edge: Image.Image, settings: Settings, height: int) -> Image.Image:
    """La primera fila de edge toca la carátula. El resultado mantiene ese orden."""
    stretched = edge.resize((SIDE, height), Image.Resampling.BICUBIC)
    stretched.paste(edge.crop((0, 0, SIDE, 1)), (0, 0))
    blurred = reflected_blur(stretched, settings.blur)
    if settings.darken:
        blurred = ImageEnhance.Brightness(blurred).enhance(1 - settings.darken)
    if settings.desaturate:
        blurred = ImageEnhance.Color(blurred).enhance(1 - settings.desaturate)

    # Smoothstep: peso cero para el fondo justo en la unión y uno al final.
    distance = np.arange(height, dtype=np.float32)
    t = np.clip(distance / (settings.blend - 1), 0, 1)
    weight = (t * t * (3 - 2 * t))[:, None, None]
    near = np.asarray(stretched, dtype=np.float32)
    far = np.asarray(blurred, dtype=np.float32)
    pixels = np.rint(near * (1 - weight) + far * weight).clip(0, 255).astype(np.uint8)
    return Image.fromarray(pixels)


def band_to_mode(band: Image.Image, mode: str, profiles: ProfilePair | None) -> Image.Image:
    if mode == "CMYK" and profiles:
        source, srgb = profiles
        return convert_profile(band, srgb, source, "CMYK")
    return band.convert(mode)


def build_canvas(
    cover: Image.Image, settings: Settings, profiles: ProfilePair | None
) -> Image.Image:
    preview = rgb_preview(cover, profiles)
    top_pad = {"top": 0, "center": PAD, "bottom": 2 * PAD}[settings.position]
    bottom_pad = 2 * PAD - top_pad
    canvas = Image.new(cover.mode, (SIDE, SIDE + 2 * PAD))
    if top_pad:
        top = preview.crop((0, 0, SIDE, settings.band))
        top = make_band(top, settings, top_pad).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        canvas.paste(band_to_mode(top, cover.mode, profiles), (0, 0))
    canvas.paste(cover, (0, top_pad))  # Sin máscara: copia íntegra, incluido el canal alfa.
    if bottom_pad:
        bottom = preview.crop((0, SIDE - settings.band, SIDE, SIDE))
        bottom = bottom.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        bottom = make_band(bottom, settings, bottom_pad)
        canvas.paste(band_to_mode(bottom, cover.mode, profiles), (0, top_pad + SIDE))
    return canvas


def save_image(image: Image.Image, path: Path, fmt: str, icc: bytes | None, settings: Settings) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    options: dict[str, object] = {}
    if icc:
        options["icc_profile"] = icc
    if fmt == "jpg":
        options.update(quality=settings.quality, subsampling=0, optimize=True)
    pil_format = "JPEG" if fmt == "jpg" else "PNG"

    # Con sobrescritura, un fallo de escritura no destruye el archivo anterior.
    if settings.overwrite:
        temporary: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".tmp", delete=False) as handle:
                temporary = Path(handle.name)
                image.save(handle, format=pil_format, **options)
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    else:
        created = False
        try:
            with path.open("xb") as handle:
                created = True
                image.save(handle, format=pil_format, **options)
        except Exception:
            if created:
                path.unlink(missing_ok=True)
            raise


def process(source: Path, target: Path, fmt: str, settings: Settings) -> None:
    if source.resolve() == target.resolve():
        raise ValueError("la entrada y la salida no pueden ser el mismo archivo")
    if target.exists() and not settings.overwrite:
        raise FileExistsError(f"ya existe {target}; use --overwrite para reemplazarlo")
    cover, icc, profiles = load_cover(source, fmt)
    canvas = build_canvas(cover, settings, profiles)
    save_image(canvas, target, fmt, icc, settings)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", nargs="?", type=Path, help="archivo o carpeta de entrada")
    parser.add_argument("--input", type=Path, help="alternativa al argumento posicional")
    parser.add_argument("-o", "--output", type=Path, help="archivo de salida o carpeta para lotes")
    parser.add_argument("--format", choices=("png", "jpg"), help="formato de salida; por defecto PNG")
    parser.add_argument("--position", choices=("top", "center", "bottom"), default="center",
                        help="posición de la portada. top amplía abajo, bottom amplía arriba (center)")
    parser.add_argument("--blur", type=float, default=65.0, help="radio de desenfoque, 0–256 (65)")
    parser.add_argument("--band", type=int, default=36, help="filas de muestra del borde, 1–1078 (36)")
    parser.add_argument("--blend", type=int, default=48, help="filas de transición, 2–178 (48)")
    parser.add_argument("--darken", type=float, default=0.0, help="oscurecimiento exterior, 0–1 (0)")
    parser.add_argument("--desaturate", type=float, default=0.0, help="desaturación exterior, 0–1 (0)")
    parser.add_argument("--quality", type=int, default=95, help="calidad JPEG, 1–100 (95)")
    parser.add_argument("--overwrite", action="store_true", help="permite reemplazar archivos de salida")
    args = parser.parse_args()
    if (args.source is None) == (args.input is None):
        parser.error("indique una entrada posicional o --input")
    if not math.isfinite(args.blur) or not 0 <= args.blur <= 256:
        parser.error("--blur debe estar entre 0 y 256")
    if not 1 <= args.band <= SIDE or not 2 <= args.blend <= PAD:
        parser.error("--band debe estar entre 1 y 1078 y --blend entre 2 y 178")
    if not 0 <= args.darken <= 1 or not 0 <= args.desaturate <= 1:
        parser.error("--darken y --desaturate deben estar entre 0 y 1")
    if not 1 <= args.quality <= 100:
        parser.error("--quality debe estar entre 1 y 100")
    return args


def main() -> int:
    # Evita fallos al imprimir nombres de archivo en terminales de Windows.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    args = parse_args()
    source = (args.source or args.input).expanduser()
    output = args.output.expanduser() if args.output else None
    settings = Settings(args.blur, args.band, args.blend, args.darken, args.desaturate,
                        args.quality, args.overwrite, args.position)

    if source.is_dir():
        fmt = args.format or "png"
        destination = output or source.with_name(source.name + "_pad")
        if destination.exists() and not destination.is_dir():
            print("Error: la salida del lote debe ser una carpeta", file=sys.stderr)
            return 2
        if destination.resolve() == source.resolve():
            print("Error: use una carpeta de salida distinta de la entrada", file=sys.stderr)
            return 2
        files = sorted(p for p in source.iterdir() if p.is_file() and p.suffix.lower() in EXTENSIONS)
        jobs = [(p, destination / f"{p.stem}_pad.{fmt}") for p in files]
        targets = [str(p.resolve()).casefold() for _, p in jobs]
        if len(targets) != len(set(targets)):
            print("Error: varios archivos producirían el mismo nombre de salida", file=sys.stderr)
            return 2
        if not jobs:
            print("No se encontraron imágenes compatibles", file=sys.stderr)
            return 1
    elif source.is_file():
        if output and not output.is_dir():
            suffix = output.suffix.lower()
            if suffix not in {".png", ".jpg", ".jpeg"}:
                print("Error: la salida debe terminar en .png, .jpg o .jpeg", file=sys.stderr)
                return 2
            fmt = "png" if suffix == ".png" else "jpg"
            if args.format and args.format != fmt:
                print("Error: --format no coincide con la extensión de salida", file=sys.stderr)
                return 2
            target = output
        else:
            fmt = args.format or "png"
            folder = output if output else source.parent
            target = folder / f"{source.stem}_pad.{fmt}"
        jobs = [(source, target)]
    else:
        print(f"Error: no existe la entrada {source}", file=sys.stderr)
        return 2

    failures = 0
    for src, dst in jobs:
        try:
            process(src, dst, fmt, settings)
            print(f"OK: {src} -> {dst}")
        except (OSError, ValueError, Image.DecompressionBombError) as exc:
            failures += 1
            print(f"Error: {src}: {exc}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
