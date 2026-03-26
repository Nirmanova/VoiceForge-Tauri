/// Screen capture utilities for VoiceForge.
///
/// Uses xcap to capture the primary monitor, resizes to max 720p,
/// encodes as JPEG quality 60, and returns base64.

use base64::{engine::general_purpose::STANDARD, Engine};

/// Capture the primary monitor and return (base64_jpeg, width, height).
/// Returns None if capture fails for any reason.
pub fn capture_screen() -> Option<(String, u32, u32)> {
    let monitors = xcap::Monitor::all().ok()?;
    let primary = monitors.into_iter().find(|m| m.is_primary()).or_else(|| {
        // Fallback: just use the first monitor
        xcap::Monitor::all().ok()?.into_iter().next()
    })?;

    let image = primary.capture_image().ok()?;
    let (orig_w, orig_h) = (image.width(), image.height());

    // Resize to max 720p (1280×720) maintaining aspect ratio
    let (target_w, target_h) = fit_dimensions(orig_w, orig_h, 1280, 720);
    let resized = image::imageops::resize(
        &image,
        target_w,
        target_h,
        image::imageops::FilterType::Triangle,
    );

    // Encode as JPEG quality 60
    let mut jpeg_buf = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut jpeg_buf);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 60);
    if image::ImageEncoder::write_image(
        encoder,
        resized.as_raw(),
        target_w,
        target_h,
        image::ExtendedColorType::Rgba8,
    )
    .is_err()
    {
        return None;
    }

    // Skip if too large (>500KB)
    if jpeg_buf.len() > 500_000 {
        log::warn!(
            "[VoiceForge] Screenshot too large ({} bytes), skipping",
            jpeg_buf.len()
        );
        return None;
    }

    let b64 = STANDARD.encode(&jpeg_buf);
    Some((b64, target_w, target_h))
}

/// Compute dimensions that fit within max_w × max_h while preserving aspect ratio.
fn fit_dimensions(w: u32, h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    if w <= max_w && h <= max_h {
        return (w, h);
    }
    let ratio_w = max_w as f64 / w as f64;
    let ratio_h = max_h as f64 / h as f64;
    let ratio = ratio_w.min(ratio_h);
    let new_w = (w as f64 * ratio).round() as u32;
    let new_h = (h as f64 * ratio).round() as u32;
    (new_w.max(1), new_h.max(1))
}
