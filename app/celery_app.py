import os
from celery import Celery


REDIS_HOST = os.getenv("REDIS_HOST", "127.0.0.1")
REDIS_PORT = os.getenv("REDIS_PORT", "6379")
DEFAULT_REDIS_URL = f"redis://{REDIS_HOST}:{REDIS_PORT}/0"

REDIS_URL = os.getenv("REDIS_URL", DEFAULT_REDIS_URL)
CELERY_BROKER_URL = os.getenv("CELERY_BROKER_URL", REDIS_URL)
CELERY_RESULT_BACKEND = os.getenv("CELERY_RESULT_BACKEND", REDIS_URL)

celery_app = Celery(
    "swarmdining",
    broker=CELERY_BROKER_URL,
    backend=CELERY_RESULT_BACKEND,
    include=["app.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_always_eager=os.getenv("CELERY_TASK_ALWAYS_EAGER", "false").lower() == "true",
    task_eager_propagates=True,
    task_publish_retry=False,
    task_publish_retry_policy={
        "max_retries": 1,
        "interval_start": 0,
        "interval_step": 0,
        "interval_max": 0,
    },
    broker_connection_retry_on_startup=False,
    broker_transport_options={
        "max_retries": 1,
        "socket_connect_timeout": 0.2,
        "socket_timeout": 0.2,
    },
    result_backend_transport_options={
        "max_retries": 1,
        "socket_connect_timeout": 0.2,
        "socket_timeout": 0.2,
    },
    beat_schedule={
        "sync-blackboard-periodic": {
            "task": "app.tasks.sync_blackboard_task",
            "schedule": 30.0,
        }
    },
)
