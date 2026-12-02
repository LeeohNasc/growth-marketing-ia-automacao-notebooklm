import { describe, expect, it } from "vitest";
import { ConnectorError, ConnectorRegistry, MockConnector, simulatedAccountsEnabled, SIMULATED_DISABLED_MESSAGE, type MockPlatformStore, type PublishConnector } from "./index";

const store: MockPlatformStore = {
  async createUpload() {
    return "x";
  },
  async publish() {},
  async find() {
    return null;
  },
};

describe("simulatedAccountsEnabled", () => {
  it("só liga com 'true' explícito (padrão desligado)", () => {
    expect(simulatedAccountsEnabled(undefined)).toBe(false);
    expect(simulatedAccountsEnabled(null)).toBe(false);
    expect(simulatedAccountsEnabled("")).toBe(false);
    expect(simulatedAccountsEnabled("false")).toBe(false);
    expect(simulatedAccountsEnabled("1")).toBe(false);
    expect(simulatedAccountsEnabled("yes")).toBe(false);
    expect(simulatedAccountsEnabled("true")).toBe(true);
    expect(simulatedAccountsEnabled(" TRUE ")).toBe(true);
  });
});

describe("ConnectorRegistry com contas simuladas", () => {
  it("sem o conector simulado: falha definitiva e clara, nunca 'publicada'", () => {
    const reg = new ConnectorRegistry();
    let err: unknown;
    try {
      reg.forAccount({ platform: "mock" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConnectorError);
    expect((err as ConnectorError).errorClass).toBe("permanent");
    expect((err as ConnectorError).code).toBe("simulated_disabled");
    expect((err as ConnectorError).message).toBe(SIMULATED_DISABLED_MESSAGE);
  });

  it("com o conector simulado registrado: usa o simulado", () => {
    const mock = new MockConnector(store);
    expect(new ConnectorRegistry().register(mock).forAccount({ platform: "mock" })).toBe(mock);
  });

  it("contas reais não são afetadas pelo recurso desligado", () => {
    const reg = new ConnectorRegistry();
    expect(() => reg.forAccount({ platform: "instagram" })).toThrow(/indisponível/);
  });
});

describe("publicações reais com o simulado desligado", () => {
  const fake = (platform: string) => ({ platform }) as unknown as PublishConnector;

  it("Instagram e Facebook nativos continuam usando os próprios conectores", () => {
    const ig = fake("instagram");
    const fb = fake("facebook");
    const reg = new ConnectorRegistry().register(ig).register(fb);
    expect(reg.forAccount({ platform: "instagram" })).toBe(ig);
    expect(reg.forAccount({ platform: "facebook", provider: "native" })).toBe(fb);
  });

  it("contas via Zernio continuam no conector da Zernio (e esperam, sem falhar, se ele não estiver configurado)", () => {
    const z = fake("zernio");
    expect(new ConnectorRegistry().register(z).forAccount({ platform: "instagram", provider: "zernio" })).toBe(z);
    let err: unknown;
    try {
      new ConnectorRegistry().forAccount({ platform: "tiktok", provider: "zernio" });
    } catch (e) {
      err = e;
    }
    expect((err as ConnectorError).errorClass).toBe("transient");
    expect((err as ConnectorError).code).toBe("zernio_not_configured");
  });
});
