"""
Strip non-speech annotations that some STT models add, e.g.
"(car honk)", "(background noise)", "(laughter)".
Applied after PRISM/snippet steps so user-facing text stays clean.
"""

import re

# Parentheticals whose content suggests a sound/event label, not speech.
_SOUND_IN_PARENS = re.compile(
    r"\s*\(\s*[^)]*?(?:"
    r"noise|honk|honking|beep|ringing|music|laughter|laughing|chuckle|giggling|"
    r"applause|clapping|sigh|sighing|cough|coughing|throat|clearing|"
    r"background|foreground|ambient|indistinct|inaudible|unintelligible|"
    r"mumbl|whisper|crosstalk|overlap|static|distortion|echo|"
    r"door|slam|knock|footsteps|rustling|wind|traffic|vehicle|engine|siren|"
    r"phone|alarm|bark|barking|meow|animal|bird|crowd|scream|shout|gunshot|"
    r"explosion|bang|thud|clatter|water|drip|keyboard|typing|mic|microphone"
    r")[^)]*\)",
    re.IGNORECASE,
)


def strip_sound_event_parentheticals(text: str) -> str:
    if not text or not text.strip():
        return text
    prev = None
    out = text
    # Repeat: some models emit several in a row
    while prev != out:
        prev = out
        out = _SOUND_IN_PARENS.sub("", out)
    return re.sub(r"  +", " ", out).strip()
