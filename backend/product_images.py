"""Admin-only product image persistence. Store HTTPS URLs, never new Base64 blobs."""
import asyncio
import base64
import binascii
import hashlib
import io
import logging
import os
from urllib.parse import urlsplit

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_DIMENSION = 1600
VALID_HEADERS = {'data:image/jpeg;base64', 'data:image/jpg;base64', 'data:image/png;base64', 'data:image/webp;base64'}
logger = logging.getLogger(__name__)


def is_embedded_image(value):
    return isinstance(value, str) and value.strip().lower().startswith('data:')


def optimize_image(data_uri):
    """Validate actual image bytes, strip metadata, resize and convert to WebP."""
    header, sep, encoded = data_uri.partition(',')
    if not sep or header.lower() not in VALID_HEADERS:
        raise HTTPException(400, 'Choose a JPG, PNG or WebP product image.')
    if len(encoded) > ((MAX_IMAGE_BYTES + 2) // 3) * 4:
        raise HTTPException(413, 'Product image must be 10 MB or smaller.')
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(400, 'Invalid product image data.') from None
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(413, 'Product image must be 10 MB or smaller.')
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.format not in ('JPEG', 'PNG', 'WEBP') or getattr(image, 'is_animated', False):
                raise HTTPException(400, 'Use a still JPG, PNG or WebP product image.')
            if image.width * image.height > MAX_PIXELS:
                raise HTTPException(413, 'Image resolution must be 24 megapixels or smaller.')
            image = ImageOps.exif_transpose(image)
            image.thumbnail((MAX_DIMENSION, MAX_DIMENSION), Image.Resampling.LANCZOS)
            transparent = 'A' in image.getbands() or 'transparency' in image.info
            image = image.convert('RGBA' if transparent else 'RGB')
            # Create a fresh image so EXIF, ICC and other metadata aren't retained.
            clean = Image.new(image.mode, image.size)
            clean.paste(image)
            output = io.BytesIO()
            clean.save(output, format='WEBP', quality=82, method=4)
            return output.getvalue()
    except HTTPException:
        raise
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(400, 'The selected image is invalid or too large.') from None


def _upload_to_cloudinary(data):
    settings = {name: (os.getenv('CLOUDINARY_' + name.upper()) or '').strip() for name in ('cloud_name', 'api_key', 'api_secret')}
    if not all(settings.values()):
        raise HTTPException(503, 'Cloudinary is not configured. Ask the admin to set its three backend variables.')
    # Lazy import lets the app boot and manage URL-based products when Cloudinary is not configured.
    try:
        import cloudinary
        import cloudinary.uploader
        cloudinary.config(**settings, secure=True)
        buffer = io.BytesIO(data)
        buffer.name = 'product.webp'
        # Identical optimized content gets the same ID; retries don't overwrite or duplicate it.
        public_id = 'mahalasa-products/' + hashlib.sha256(data).hexdigest()
        result = cloudinary.uploader.upload(buffer, resource_type='image', public_id=public_id,
                                            overwrite=False, unique_filename=False, timeout=45)
        image_url = result.get('secure_url')
        parsed = urlsplit(image_url or '')
        if parsed.scheme != 'https' or parsed.hostname != 'res.cloudinary.com':
            raise ValueError('Cloudinary did not return a secure delivery URL')
        return image_url
    except Exception as exc:
        # Do not return or log provider exception details: they can contain request credentials.
        logger.warning('Cloudinary upload failed: %s', type(exc).__name__)
        raise HTTPException(502, 'Could not upload image to Cloudinary. Check backend credentials, plan limits and connection, then retry.') from None


def _normalize_images(images):
    if not isinstance(images, list) or len(images) > 10:
        raise HTTPException(400, 'A product may have at most 10 images.')
    result = []
    for value in images:
        if not isinstance(value, str):
            raise HTTPException(400, 'Invalid product image.')
        value = value.strip()
        if not value:
            continue
        if is_embedded_image(value):
            result.append(_upload_to_cloudinary(optimize_image(value)))
        else:
            # Never download arbitrary external URLs on behalf of the user (SSRF risk).
            try:
                parsed = urlsplit(value)
            except ValueError:
                raise HTTPException(400, 'Invalid product image URL.') from None
            if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or len(value) > 4096:
                raise HTTPException(400, 'Product image URL must be an HTTP or HTTPS URL.')
            result.append(value)
    return result


async def persist_product_images(images):
    # Pillow and the Cloudinary SDK use synchronous APIs; don't block the FastAPI loop.
    return await asyncio.to_thread(_normalize_images, images)
