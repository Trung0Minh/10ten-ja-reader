#!/usr/bin/env python3

import argparse
import json
import os
import socketserver
import sys
import time

SCHEMA_VERSION = 1
MAX_REQUEST_BYTES = 64 * 1024


def error_response(message):
    return {"ok": False, "error": {"message": message}}


def handle_request(request, ocr):
    if not isinstance(request, dict) or request.get("schemaVersion") != SCHEMA_VERSION:
        return error_response("Unsupported OCR request schema version.")

    image = request.get("image")
    if not isinstance(image, str) or not os.path.isfile(image):
        return error_response("OCR image file not found.")

    try:
        text = ocr(image)
    except Exception as error:  # noqa: BLE001
        return error_response(f"OCR failed: {error}")

    return {"ok": True, "text": text}


class OcrServer(socketserver.UnixStreamServer):
    def __init__(self, socket_path, ocr):
        self.ocr = ocr
        self.last_activity = time.monotonic()
        super().__init__(socket_path, OcrHandler)


class OcrHandler(socketserver.StreamRequestHandler):
    def handle(self):
        self.server.last_activity = time.monotonic()
        try:
            line = self.rfile.readline(MAX_REQUEST_BYTES)
            response = handle_request(json.loads(line.decode("utf-8")), self.server.ocr)
        except (ValueError, UnicodeDecodeError):
            response = error_response("Invalid OCR request.")
        self.wfile.write(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")
        self.server.last_activity = time.monotonic()


def main():
    parser = argparse.ArgumentParser(description="10ten manga-ocr service")
    parser.add_argument("--socket", required=True)
    parser.add_argument(
        "--idle-timeout",
        type=float,
        default=0,
        help="exit after this many idle seconds (0: keep running)",
    )
    args = parser.parse_args()

    from manga_ocr import MangaOcr

    ocr = MangaOcr()

    try:
        os.unlink(args.socket)
    except FileNotFoundError:
        pass

    previous_umask = os.umask(0o177)
    try:
        server = OcrServer(args.socket, ocr)
    finally:
        os.umask(previous_umask)
    os.chmod(args.socket, 0o600)

    server.timeout = 5
    try:
        while (
            args.idle_timeout <= 0
            or time.monotonic() - server.last_activity < args.idle_timeout
        ):
            server.handle_request()
    finally:
        server.server_close()
        try:
            os.unlink(args.socket)
        except FileNotFoundError:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
