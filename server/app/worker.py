"""Standalone processing worker:  python -m app.worker
Run one per machine (a GPU box when splat training is on). Shares the database and storage with the API."""
import logging
import time

from app.jobs import run_next


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    logging.getLogger("walkthru.jobs").info("worker started")
    while True:
        if not run_next():
            time.sleep(3)


if __name__ == "__main__":
    main()
