import base64
import binascii
import json
import os
import re
import tempfile
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

MAX_IMAGE_BYTES = 12 * 1024 * 1024
MAX_REQUEST_BYTES = 20 * 1024 * 1024
MAX_OUTPUT_BYTES = 4 * 1024 * 1024
ALLOWED_MIME = {"image/avif", "image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"}
PIPELINE = None


def is_loopback_url(value):
    try:
        parsed = urlparse(value)
        return parsed.scheme in {"http", "https"} and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
    except ValueError:
        return False


def markdown_to_text(markdown):
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", markdown)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"```[^\n]*\n?", "", text)
    text = re.sub(r"^\s{0,3}#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"[*_`>|]", "", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def load_pipeline():
    global PIPELINE
    if PIPELINE is None:
        from paddleocr import PPStructureV3
        PIPELINE = PPStructureV3(
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            engine="paddle",
        )
    return PIPELINE


def recognize(image_bytes, mime):
    if mime not in ALLOWED_MIME:
        raise ValueError("Unsupported image MIME type.")
    suffix = {"image/avif": ".avif", "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/bmp": ".bmp", "image/webp": ".webp"}[mime]
    with tempfile.TemporaryDirectory(prefix="agentic-ocr-") as temp:
        source = Path(temp) / f"source{suffix}"
        source.write_bytes(image_bytes)
        output = Path(temp) / "output"
        output.mkdir()
        results = load_pipeline().predict(input=str(source))
        for result in results:
            result.save_to_markdown(save_path=str(output))
        files = sorted(output.rglob("*.md"))
        if not files:
            raise RuntimeError("PaddleOCR produced no Markdown output.")
        parts = []
        total = 0
        for file in files:
            separator_bytes = 2 if parts else 0
            if total + separator_bytes + file.stat().st_size > MAX_OUTPUT_BYTES:
                raise RuntimeError("Layout OCR output exceeded the 4 MB limit.")
            parts.append(file.read_bytes())
            total += separator_bytes + file.stat().st_size
        markdown = b"\n\n".join(parts).decode("utf-8").strip()
    markdown = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", markdown)
    return {"markdown": markdown, "text": markdown_to_text(markdown), "blocks": []}


class LayoutOcrHandler(BaseHTTPRequestHandler):
    server_version = "AgenticGraphLocalOCR/1"
    protocol_version = "HTTP/1.1"

    def setup(self):
        super().setup()
        self.connection.settimeout(180)

    def allowed_origin(self):
        origin = self.headers.get("Origin", "")
        if origin and not is_loopback_url(origin):
            return ""
        return origin or "*"

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", self.allowed_origin())
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def validate_request(self):
        if self.path != "/ocr" or self.headers.get("X-Agentic-OCR") != "layout-v1":
            return "Forbidden."
        origin = self.headers.get("Origin", "")
        if origin and not is_loopback_url(origin):
            return "Only loopback application origins are allowed."
        if not is_loopback_url(f"http://{self.headers.get('Host', '')}"):
            return "Only loopback hosts are allowed."
        return ""

    def do_OPTIONS(self):
        error = self.validate_request()
        if error:
            self.send_json(403, {"ok": False, "error": error})
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.allowed_origin())
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Agentic-OCR")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        error = self.validate_request()
        if error:
            self.send_json(403, {"ok": False, "error": error})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"ok": False, "error": "Invalid Content-Length."})
            return
        if length <= 0 or length > MAX_REQUEST_BYTES:
            self.send_json(413, {"ok": False, "error": "Request exceeds the 20 MB limit."})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("Expected a JSON object.")
            encoded = payload.get("image")
            if not isinstance(encoded, str):
                raise ValueError("Expected a base64 image string.")
            image = base64.b64decode(encoded, validate=True)
            if not image or len(image) > MAX_IMAGE_BYTES:
                raise ValueError("Image exceeds the 12 MB limit.")
            result = recognize(image, str(payload.get("mime", "")))
            self.send_json(200, {"ok": True, "result": result})
        except (ValueError, binascii.Error, json.JSONDecodeError) as error:
            self.send_json(400, {"ok": False, "error": str(error)[:500]})
        except Exception:
            traceback.print_exc()
            self.send_json(500, {"ok": False, "error": "Local layout OCR failed. Check the sidecar log."})

    def log_message(self, format_string, *args):
        print(f"[local-ocr] {format_string % args}", flush=True)


def main():
    port = int(os.environ.get("OCR_LAYOUT_PORT", "8765"))
    server = ThreadingHTTPServer(("127.0.0.1", port), LayoutOcrHandler)
    server.daemon_threads = True
    print(f"Local layout OCR listening on http://127.0.0.1:{port}/ocr", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
