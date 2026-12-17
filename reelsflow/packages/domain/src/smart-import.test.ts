import { describe, expect, it } from "vitest";
import { classifyImportUrl, hopUrlError, importFileName, isBlockedIp, mp4DurationS, sniffVideoMime } from "./smart-import";

describe("classifyImportUrl", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "dQw4w9WgXcQ", false],
    ["youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ", false],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ", false],
    ["https://m.youtube.com/shorts/aBcDeFgHiJk", "aBcDeFgHiJk", true],
    ["https://www.youtube.com/shorts/aBcDeFgHiJk?feature=share", "aBcDeFgHiJk", true],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ", false],
    ["http://youtube.com/live/dQw4w9WgXcQ", "dQw4w9WgXcQ", false],
  ])("YouTube %s", (u, id, short) => {
    const r = classifyImportUrl(u);
    expect(r).toMatchObject({ kind: "youtube", videoId: id, short });
  });
  it("YouTube sem id válido é inválido", () => {
    expect(classifyImportUrl("https://www.youtube.com/channel/UCxyz").kind).toBe("invalid");
    expect(classifyImportUrl("https://youtu.be/curto").kind).toBe("invalid");
  });
  it("Google Drive: arquivo vira download oficial; pasta é recusada", () => {
    for (const u of [
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing",
      "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      "https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&export=download",
    ]) {
      expect(classifyImportUrl(u)).toEqual({ kind: "gdrive", host: "drive.google.com", fetchUrl: "https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&export=download&confirm=t" });
    }
    expect(classifyImportUrl("https://drive.google.com/drive/folders/1AbCdEfGhIjK")).toEqual({ kind: "invalid", reason: "gdrive_folder" });
  });
  it("Dropbox: força dl=1 e mantém rlkey; pasta é recusada", () => {
    const r = classifyImportUrl("https://www.dropbox.com/scl/fi/abc123/aula.mp4?rlkey=xyz&dl=0");
    expect(r).toEqual({ kind: "dropbox", host: "www.dropbox.com", fetchUrl: "https://www.dropbox.com/scl/fi/abc123/aula.mp4?rlkey=xyz&dl=1" });
    expect(classifyImportUrl("https://dropbox.com/s/abc/v.mp4?raw=1")).toMatchObject({ fetchUrl: "https://www.dropbox.com/s/abc/v.mp4?dl=1" });
    expect(classifyImportUrl("https://www.dropbox.com/scl/fo/abc/xyz?rlkey=1")).toEqual({ kind: "invalid", reason: "dropbox_folder" });
  });
  it("URL direta: só https público, sem porta, credenciais ou IP", () => {
    expect(classifyImportUrl("https://cdn.exemplo.com/v.mp4#x")).toEqual({ kind: "direct", host: "cdn.exemplo.com", fetchUrl: "https://cdn.exemplo.com/v.mp4" });
    const bad: Array<[string, string]> = [
      ["http://cdn.exemplo.com/v.mp4", "not_https"], ["ftp://x.com/a", "not_https"], ["file:///etc/passwd", "not_https"],
      ["https://u:p@x.com/v.mp4", "credentials"], ["https://x.com:8443/v.mp4", "port"],
      ["https://127.0.0.1/v.mp4", "ip_literal"], ["https://2130706433/", "ip_literal"], ["https://0x7f000001/", "ip_literal"],
      ["https://[::1]/v.mp4", "ip_literal"], ["https://169.254.169.254/latest/meta-data", "ip_literal"],
      ["https://localhost/v.mp4", "local_host"], ["https://intranet/v.mp4", "local_host"], ["https://db.internal/x", "local_host"],
      ["", "empty"], ["https://" + "a".repeat(2100) + ".com", "too_long"],
    ];
    for (const [u, reason] of bad) expect(classifyImportUrl(u), u).toEqual({ kind: "invalid", reason });
  });
  it("hopUrlError vale para redirecionamentos", () => {
    expect(hopUrlError(new URL("https://dl.dropboxusercontent.com/x"))).toBeNull();
    expect(hopUrlError(new URL("http://dl.dropboxusercontent.com/x"))).toBe("not_https");
    expect(hopUrlError(new URL("https://10.0.0.1/x"))).toBe("ip_literal");
  });
});

describe("isBlockedIp", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fd00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "2002:a00:1::", "2001:0:4136::", "lixo", "1.2.3"])("bloqueia %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });
  it.each(["8.8.8.8", "142.250.79.46", "172.32.0.1", "2607:f8b0:4004:c07::64", "::ffff:8.8.8.8", "2a03:2880:f12f:83:face:b00c:0:25de"])("permite %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

function box(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(body, 8);
  return out;
}
function mvhd(ts: number, dur: number): Uint8Array {
  const b = new Uint8Array(100);
  const dv = new DataView(b.buffer);
  dv.setUint32(12, ts);
  dv.setUint32(16, dur);
  return box("mvhd", b);
}
const cat = (...xs: Uint8Array[]) => { const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };

describe("arquivo", () => {
  const ftyp = (brand: string) => box("ftyp", new Uint8Array([...brand].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0])));
  it("sniffVideoMime", () => {
    expect(sniffVideoMime(ftyp("isom"))).toBe("video/mp4");
    expect(sniffVideoMime(ftyp("qt  "))).toBe("video/quicktime");
    expect(sniffVideoMime(new TextEncoder().encode("<!DOCTYPE html><html>"))).toBeNull();
    expect(sniffVideoMime(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
  it("mp4DurationS com moov no fim (depois do mdat)", () => {
    const f = cat(ftyp("isom"), box("mdat", new Uint8Array(500)), box("moov", mvhd(1000, 70_000)));
    expect(mp4DurationS(f)).toBe(70);
    expect(mp4DurationS(cat(ftyp("isom"), box("mdat", new Uint8Array(10))))).toBeNull();
    expect(mp4DurationS(new Uint8Array([0, 0, 0, 99, 1, 2]))).toBeNull();
  });
  it("importFileName", () => {
    expect(importFileName('attachment; filename="Aula 01.mp4"', "https://x.com/a", "x")).toBe("Aula 01");
    expect(importFileName("attachment; filename*=UTF-8''Reuni%C3%A3o.mov", "https://x.com/a", "x")).toBe("Reunião");
    expect(importFileName(null, "https://x.com/videos/meu%20video.mp4?a=1", "x")).toBe("meu video");
    expect(importFileName(null, "https://x.com/", "Importado de x.com")).toBe("Importado de x.com");
  });
});
