from http.server import BaseHTTPRequestHandler, HTTPServer

class Router:
    def __init__(self):
        self.routes = {}

    def add(self, method, path):
        def wrapper(handler):
            self.routes[(method.upper(), path)] = handler
            return handler
        return wrapper

    def resolve(self, method, path):
        return self.routes.get((method.upper(), path))

router = Router()

@router.add("GET", "/")
def home(request):
    return 200, "Welcome Home"

@router.add("GET", "/about")
def about(request):
    return 200, "About Page"

class RequestHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        handler = router.resolve("GET", self.path)
        if handler:
            status, body = handler(self)
        else:
            status, body = 404, "404 Not Found"
        
        self.send_response(status)
        self.send_header("Content-type", "text/plain")
        self.end_headers()
        self.wfile.write(body.encode())

if __name__ == "__main__":
    server = HTTPServer(("localhost", 8080), RequestHandler)
    print("Server running on http://localhost:8080")
    server.serve_forever()
