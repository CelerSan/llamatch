"""Speech-to-text, shared by audio files sent with a message (step 29d) and dictation
(step 65). Two engines:
- "local": faster-whisper with a Whisper model put in the image at build time (WHISPER_MODEL),
  never downloaded while Llamatch runs;
- "api": an OpenAI-compatible server (POST <address>/audio/transcriptions).
"""

from llamatch.transcription.base import Transcriber, Transcript, TranscriptionError

__all__ = ["Transcriber", "Transcript", "TranscriptionError"]
