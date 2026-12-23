package dev.alaz.ideaboard;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SecurityHeadersTest {

    @Value("${local.server.port}")
    int port;

    private final HttpClient client = HttpClient.newHttpClient();

    private HttpResponse<String> send(String method, String path) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .method(method, HttpRequest.BodyPublishers.noBody())
                .build();
        return client.send(req, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void indexIsServedWithStrictHeaders() throws Exception {
        var res = send("GET", "/");
        assertEquals(200, res.statusCode());
        var h = res.headers();
        String csp = h.firstValue("Content-Security-Policy").orElse("");
        assertTrue(csp.contains("default-src 'none'"));
        assertTrue(csp.contains("script-src 'self'"));
        assertFalse(csp.contains("unsafe-inline"));
        assertEquals("DENY", h.firstValue("X-Frame-Options").orElse(""));
        assertEquals("nosniff", h.firstValue("X-Content-Type-Options").orElse(""));
        assertEquals("no-referrer", h.firstValue("Referrer-Policy").orElse(""));
        assertTrue(h.firstValue("Permissions-Policy").isPresent());
        assertTrue(h.firstValue("Set-Cookie").isEmpty(), "server must not set cookies");
    }

    @Test
    void staticFilesAreReachable() throws Exception {
        assertEquals(200, send("GET", "/js/app.js").statusCode());
        assertEquals(200, send("GET", "/css/style.css").statusCode());
        assertEquals(200, send("GET", "/assets/pin.webp").statusCode());
        assertEquals(200, send("GET", "/scrapbook.html").statusCode());
        assertEquals(200, send("GET", "/js/scrapbook.js").statusCode());
        assertEquals(200, send("GET", "/js/shared.js").statusCode());
    }

    @Test
    void offlineFilesAreServedAndRevalidated() throws Exception {
        var sw = send("GET", "/sw.js");
        assertEquals(200, sw.statusCode());
        assertTrue(sw.headers().firstValue("Content-Type").orElse("").contains("javascript"));
        assertTrue(sw.headers().firstValue("Cache-Control").orElse("").contains("no-cache"));
        var manifest = send("GET", "/manifest.json");
        assertEquals(200, manifest.statusCode());
        String type = manifest.headers().firstValue("Content-Type").orElse("none");
        assertTrue(type.contains("json"), "manifest is sent as " + type);
    }

    @Test
    void writesAreRefused() throws Exception {
        for (String m : new String[] {"POST", "PUT", "DELETE", "PATCH"}) {
            assertEquals(403, send(m, "/").statusCode(), m + " should be refused");
        }
    }

    @Test
    void unknownPathsDoNotLeakDetails() throws Exception {
        var res = send("GET", "/actuator/env");
        assertTrue(res.statusCode() >= 400);
        assertFalse(res.body().contains("Exception"));
        assertFalse(res.body().toLowerCase().contains("tomcat"));
    }
}
