package ai.dos.law;

import java.util.Objects;

/**
 * Binary OOXML ({@code .docx}) download payload returned by {@code GET /v1/law/templates/{id}/docx}.
 *
 * @param data               raw binary {@code .docx} (PKZIP/OOXML) bytes (never {@code null})
 * @param contentType        response {@code Content-Type} header value (never {@code null})
 * @param contentDisposition optional {@code Content-Disposition} header value
 * @param filename           optional filename parsed from {@code Content-Disposition}
 * @param requestId          optional {@code X-Request-Id} correlation header
 */
public record TemplateDocxDownload(
    byte[] data,
    String contentType,
    String contentDisposition,
    String filename,
    String requestId
) {
    public TemplateDocxDownload {
        Objects.requireNonNull(data, "data must not be null");
        Objects.requireNonNull(contentType, "contentType must not be null");
    }
}
