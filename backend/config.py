import os
import tempfile

# Prefix for tempfile.mkdtemp — must match cleanup in main.py lifespan.
VOICEFORGE_MKDTEMP_PREFIX = "voiceforge-"

APP_VERSION = "2.0.0"

TEMP_DIR = os.path.join(tempfile.gettempdir(), "voiceforge")
os.makedirs(TEMP_DIR, exist_ok=True)

SERVER_HOST = "0.0.0.0"
SERVER_PORT = 8000

DEFAULT_TIMEOUT = 30
MAX_RECORDING_DURATION = 300
