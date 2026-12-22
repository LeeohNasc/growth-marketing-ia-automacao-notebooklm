import { describe, expect, it } from "vitest";
import { S3Signer, S3Storage, EMPTY_SHA256 } from "../src/s3";

// Vetores oficiais da documentação AWS SigV4 para S3 (credenciais de exemplo públicas da AWS, sem valor real).
const AWS = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" };
const at = new Date("2013-05-24T00:00:00Z");

describe("S3 SigV4", () => {
  it("URL pré-assinada = exemplo oficial da AWS (GET test.txt, 86400 s)", () => {
    const s = new S3Signer({ ...AWS, endpoint: "https://examplebucket.s3.amazonaws.com", bucket: "examplebucket", pathStyle: false });
    const url = s.presign("GET", "test.txt", 86400, at);
    expect(url).toContain("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
    expect(url.startsWith("https://examplebucket.s3.amazonaws.com/test.txt?")).toBe(true);
  });

  it("cabeçalho Authorization = exemplo oficial da AWS (GET com Range)", () => {
    const s = new S3Signer({ ...AWS, endpoint: "https://examplebucket.s3.amazonaws.com", bucket: "examplebucket", pathStyle: false });
    const r = s.headers("GET", "test.txt", {}, { range: "bytes=0-9" }, EMPTY_SHA256, at);
    expect(r.headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("path-style com prefixo (R2/Supabase S3) e chaves com espaço/acentos são codificadas", () => {
    const s = new S3Signer({ ...AWS, region: "auto", endpoint: "http://127.0.0.1:54321/storage/v1/s3", bucket: "media" });
    const url = s.presign("GET", "ws/id/Meu vídeo (1).mp4", 60, at);
    expect(url.startsWith("http://127.0.0.1:54321/storage/v1/s3/media/ws/id/Meu%20v%C3%ADdeo%20%281%29.mp4?")).toBe(true);
    expect(() => s.presign("GET", "x", 0, at)).toThrow();
    expect(() => s.presign("GET", "x", 604801, at)).toThrow();
  });

  it("adaptador: lista com paginação, apaga ignorando 404 e HEAD para exists (servidor simulado)", async () => {
    const calls: { method: string; url: string }[] = [];
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ method: init?.method ?? "GET", url });
      if (url.includes("list-type=2") && !url.includes("continuation-token"))
        return new Response("<ListBucketResult><Key>a/1.mp4</Key><IsTruncated>true</IsTruncated><NextContinuationToken>t&amp;2</NextContinuationToken></ListBucketResult>");
      if (url.includes("continuation-token=t%262")) return new Response("<ListBucketResult><Key>a/2 &amp; b.mp4</Key><IsTruncated>false</IsTruncated></ListBucketResult>");
      if (init?.method === "DELETE") return new Response(null, { status: url.includes("sumiu") ? 404 : 204 });
      if (init?.method === "HEAD") return new Response(null, { status: url.includes("existe") ? 200 : 404 });
      return new Response("?", { status: 500 });
    };
    const st = new S3Storage({ ...AWS, region: "auto", endpoint: "https://conta.r2.cloudflarestorage.com", bucket: "media" }, fake);
    expect(await st.list("a/")).toEqual(["a/1.mp4", "a/2 & b.mp4"]);
    await st.remove(["a/1.mp4", "a/sumiu.mp4"]);
    expect(await st.exists("a/existe.mp4")).toBe(true);
    expect(await st.exists("a/nao.mp4")).toBe(false);
    expect(calls.every((c) => c.url.startsWith("https://conta.r2.cloudflarestorage.com/media"))).toBe(true);
    expect(await st.signedUrl("a/1.mp4", 7200)).toContain("X-Amz-Expires=7200");
  });
});
