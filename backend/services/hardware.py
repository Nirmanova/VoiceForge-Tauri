"""
Adaptive hardware detection for VoiceForge.

Detects the best available compute device ONCE at startup.
Returns cached result instantly on all subsequent calls.

Fallback chain (highest to lowest priority):
  1. CUDA          — NVIDIA GPU
  2. OpenVINO NPU  — Intel Core Ultra NPU (requires Intel NPU driver)
  3. OpenVINO GPU  — Intel Arc iGPU
  4. DirectML      — Any Windows GPU/NPU via onnxruntime-directml
  5. MKL CPU       — Intel MKL-optimized CPU
  6. CPU           — Always available, never fails

Detection probes only — never auto-installs libraries.
Missing library or absent hardware silently falls to the next level.
"""

import logging
import threading
from dataclasses import dataclass

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DeviceConfig:
    backend: str        # "cuda" | "openvino_npu" | "openvino_gpu" |
                        # "directml" | "mkl_cpu" | "cpu"
    device: str         # device string for the chosen framework
    compute_type: str   # "float16" | "int8" | "float32"
    description: str    # human-readable label for Settings UI


_device_config: DeviceConfig | None = None
_lock = threading.Lock()


def get_device_config() -> DeviceConfig:
    """Return cached DeviceConfig.  Detects hardware only on first call.

    Thread-safe via double-checked locking.
    All subsequent calls return the cached result in microseconds.
    """
    global _device_config
    if _device_config is not None:
        return _device_config
    with _lock:
        if _device_config is None:
            _device_config = _detect_best_device()
    return _device_config


def reset_device_config() -> DeviceConfig:
    """Force re-detection.  Only called from Settings -> Re-detect button."""
    global _device_config
    with _lock:
        _device_config = None
    return get_device_config()


def _probe_npu(core) -> bool:
    """Returns True only if NPU can actually compile a model, not just enumerate."""
    try:
        import openvino as ov
        import numpy as np
        from openvino.runtime import opset13 as ops
        param_a = ops.parameter([1], np.float32, name="a")
        param_b = ops.parameter([1], np.float32, name="b")
        result = ops.add(param_a, param_b)
        model = ov.Model([result], [param_a, param_b], "probe")
        core.compile_model(model, "NPU")
        return True
    except Exception as e:
        logger.warning("NPU probe failed: %s", e)
        return False


def _detect_best_device() -> DeviceConfig:
    """Try each backend in priority order.  Never raises."""
    logger.info("VoiceForge: Starting hardware detection...")

    # Level 1: CUDA (NVIDIA GPU)
    try:
        import torch
        if torch.cuda.is_available():
            name = torch.cuda.get_device_name(0)
            cfg = DeviceConfig(
                backend="cuda", device="cuda", compute_type="float16",
                description=f"NVIDIA GPU — {name}",
            )
            logger.info("Hardware detected: %s", cfg.description)
            return cfg
    except Exception:
        pass

    # Levels 2 & 3: OpenVINO (single Core() for both NPU and iGPU probes)
    try:
        from openvino.runtime import Core
        core = Core()
        devices = core.available_devices

        if "NPU" in devices and _probe_npu(core):
            cfg = DeviceConfig(
                backend="openvino_npu", device="NPU", compute_type="int8",
                description="Intel NPU — OpenVINO",
            )
            logger.info("Inference device: NPU — %s", cfg.description)
            return cfg

        if "GPU" in devices:
            cfg = DeviceConfig(
                backend="openvino_gpu", device="GPU", compute_type="float16",
                description="Intel iGPU — OpenVINO",
            )
            logger.info("Hardware detected: %s", cfg.description)
            return cfg
    except Exception:
        pass

    # Level 4: ONNX Runtime + DirectML (universal Windows GPU/NPU)
    try:
        import onnxruntime as ort
        if "DmlExecutionProvider" in ort.get_available_providers():
            cfg = DeviceConfig(
                backend="directml", device="dml", compute_type="float16",
                description="GPU/NPU — DirectML (ONNX Runtime)",
            )
            logger.info("Hardware detected: %s", cfg.description)
            return cfg
    except Exception:
        pass

    # Level 5: MKL-optimised CPU
    try:
        import mkl  # noqa: F401
        cfg = DeviceConfig(
            backend="mkl_cpu", device="cpu", compute_type="int8",
            description="CPU — Intel MKL optimized",
        )
        logger.info("Hardware detected: %s", cfg.description)
        return cfg
    except Exception:
        pass

    # Level 6: basic CPU (always succeeds)
    cfg = DeviceConfig(
        backend="cpu", device="cpu", compute_type="int8",
        description="CPU — Standard",
    )
    logger.info("Hardware detected: %s", cfg.description)
    return cfg
