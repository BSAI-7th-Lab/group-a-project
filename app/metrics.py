from collections import deque
import threading
import time
from typing import Deque, Dict, Any


class RuntimeMetrics:
    """Thread-safe in-memory tracker for HTTP request counts, errors, and latencies."""

    def __init__(self, window_size: int = 200) -> None:
        self._lock = threading.Lock()
        self._started_at = time.monotonic()
        self._total_requests = 0
        self._error_responses = 0
        self._latencies_ms: Deque[float] = deque(maxlen=window_size)
        self._last_latency_ms = 0.0
        self._max_latency_ms = 0.0

    def record_request(self, latency_ms: float, status_code: int) -> None:
        """Record a completed HTTP request's duration and status code."""
        with self._lock:
            self._total_requests += 1
            if status_code >= 500:
                self._error_responses += 1
            rounded = round(max(0.0, latency_ms), 3)
            self._latencies_ms.append(rounded)
            self._last_latency_ms = rounded
            if rounded > self._max_latency_ms:
                self._max_latency_ms = rounded

    def snapshot(self) -> Dict[str, Any]:
        """Return a JSON-serializable summary of runtime latency and request counters."""
        with self._lock:
            count = len(self._latencies_ms)
            avg_ms = round(sum(self._latencies_ms) / count, 3) if count else 0.0
            return {
                "uptime_seconds": round(time.monotonic() - self._started_at, 2),
                "total_requests": self._total_requests,
                "error_responses": self._error_responses,
                "avg_latency_ms": avg_ms,
                "last_latency_ms": self._last_latency_ms,
                "max_latency_ms": self._max_latency_ms,
                "sample_window": count,
            }


runtime_metrics = RuntimeMetrics()
