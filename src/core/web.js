import https from "node:https";
import http from "node:http";

/**
 * Fetch content from a URL
 * Similar to Claude Code's WebFetch tool
 */
export async function fetchUrl(url, options = {}) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const client = parsedUrl.protocol === "https:" ? https : http;

    const requestOptions = {
      method: options.method || "GET",
      headers: {
        "User-Agent": "CODE-ME/0.1.0",
        ...options.headers
      },
      timeout: options.timeout || 10000
    };

    const req = client.request(parsedUrl, requestOptions, (res) => {
      let data = "";

      // Handle redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchUrl(res.headers.location, options).then(resolve, reject);
      }

      res.on("data", (chunk) => {
        data += chunk;
      });

      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    });

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout"));
    });

    req.end();
  });
}

/**
 * Simple HTML to text conversion
 */
export function htmlToText(html) {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Fetch and convert URL to markdown-like text
 */
export async function fetchUrlAsText(url) {
  try {
    const response = await fetchUrl(url);

    if (response.status !== 200) {
      throw new Error(`HTTP ${response.status}`);
    }

    const contentType = response.headers["content-type"] || "";

    if (contentType.includes("text/html")) {
      return htmlToText(response.body);
    }

    return response.body;
  } catch (error) {
    throw new Error(`Failed to fetch ${url}: ${error.message}`);
  }
}
