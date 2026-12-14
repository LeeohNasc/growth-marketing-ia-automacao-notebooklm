import { describe, expect, it } from "vitest";
import {
  assistantToolScope,
  ACTION_MIN_LEVEL,
  ASSISTANT_ACTION_KINDS,
  ASSISTANT_DESTINATION_KEYS,
  HELP_TOPIC_KEYS,
  HELP_TOPICS,
  assistantTier,
  compactConversation,
  destinationHref,
  findConflicts,
  pageContext,
  quickSuggestions,
  resolveNavigation,
} from "./index";

describe("navegação assistida (sem IA)", () => {
  it.each([
    ["Abra meu calendário.", "calendar"],
    ["Quero ir para a biblioteca", "library"],
    ["Onde vejo minhas campanhas?", "campaigns"],
    ["Me leve às conexões", "accounts"],
    ["abrir prévia do feed", "feed"],
    ["Me leva pro composer", "quick"],
    ["ir para publicação rápida", "quick"],
    ["onde fica o calendário editorial", "ai_plan"],
  ])("%s → %s", (text, key) => {
    expect(resolveNavigation(text)).toBe(key);
  });

  it("não sequestra frases que não são navegação nem textos longos", () => {
    expect(resolveNavigation("Crie uma legenda sobre o calendário de eventos")).toBeNull();
    expect(resolveNavigation("Meu Instagram está conectado?")).toBeNull();
    expect(resolveNavigation(`abra ${"x".repeat(100)} calendário`)).toBeNull();
    expect(resolveNavigation("abra o google.com")).toBeNull();
  });

  it("destino vira caminho interno do workspace atual; slug estranho é recusado", () => {
    expect(destinationHref("minha-loja", "calendar")).toBe("/w/minha-loja/calendar");
    expect(destinationHref("minha-loja", "feed")).toBe("/w/minha-loja/calendar/feed");
    expect(() => destinationHref("../x", "calendar")).toThrow();
    expect(() => destinationHref("https://evil.com", "calendar")).toThrow();
    for (const k of ASSISTANT_DESTINATION_KEYS) expect(destinationHref("ws", k)).toMatch(/^\/w\/ws\/[a-z/]+$/);
  });
});

describe("contexto e sugestões", () => {
  it("identifica a seção pelo caminho (mais específico primeiro)", () => {
    expect(pageContext("calendar/feed").key).toBe("feed");
    expect(pageContext("calendar").key).toBe("calendar");
    expect(pageContext("create/quick").key).toBe("composer");
    expect(pageContext("create/studio/123").key).toBe("studio");
    expect(pageContext("queue").key).toBe("queue");
    expect(pageContext("algo/estranho").key).toBe("other");
    expect(pageContext(null).key).toBe("other");
  });
  it("leitor não recebe sugestões de criação", () => {
    expect(quickSuggestions("campaigns", true).some((s) => s.startsWith("Crie"))).toBe(true);
    expect(quickSuggestions("campaigns", false).some((s) => s.startsWith("Crie"))).toBe(false);
  });
  it("ajuda cobre os tópicos principais, com textos curtos", () => {
    for (const k of ["conectar_conta", "publicar", "studio", "agendar_varios", "visao_geral"]) expect(HELP_TOPIC_KEYS).toContain(k);
    for (const k of HELP_TOPIC_KEYS) expect(HELP_TOPICS[k].length).toBeLessThan(700);
  });
});

describe("economia", () => {
  it("modelo econômico por padrão; capaz para planejamento/diagnóstico", () => {
    expect(assistantTier("Crie uma legenda para meu post")).toBe("fast");
    expect(assistantTier("Meu Instagram está conectado?")).toBe("fast");
    expect(assistantTier("Crie uma campanha de 15 dias")).toBe("smart");
    expect(assistantTier("Por que minhas publicações estão falhando?")).toBe("smart");
  });
  it("conversa longa: mantém as últimas mensagens e resume o resto sem IA", () => {
    const turns = Array.from({ length: 14 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `msg ${i} ${"y".repeat(300)}` }));
    const c = compactConversation(turns, 8);
    expect(c.recent).toHaveLength(8);
    expect(c.summary).toContain("msg 0");
    expect(c.summary).not.toContain("msg 1 ");
    expect(c.summary!.length).toBeLessThan(1200);
    expect(compactConversation(turns.slice(0, 4)).summary).toBeNull();
  });
});

describe("níveis de ação e conflitos", () => {
  it("todo tipo tem nível; publicar, cancelar e retomar são C", () => {
    for (const k of ASSISTANT_ACTION_KINDS) expect(["B", "C"]).toContain(ACTION_MIN_LEVEL[k]);
    expect(ACTION_MIN_LEVEL.schedule_campaign).toBe("C");
    expect(ACTION_MIN_LEVEL.cancel_jobs).toBe("C");
    expect(ACTION_MIN_LEVEL.retry_jobs).toBe("C");
    expect(ACTION_MIN_LEVEL.update_captions).toBe("B");
  });
  it("conflitos respeitam o espaçamento mínimo de cada conta", () => {
    const jobs = [
      { id: "1", accountId: "a", scheduledAt: "2026-12-20T12:00:00Z" },
      { id: "2", accountId: "a", scheduledAt: "2026-12-20T12:20:00Z" },
      { id: "3", accountId: "a", scheduledAt: "2026-12-20T14:00:00Z" },
      { id: "4", accountId: "b", scheduledAt: "2026-12-20T12:05:00Z" },
    ];
    expect(findConflicts(jobs, { a: 30, b: 30 })).toEqual([{ a: "1", b: "2", accountId: "a", minutes: 20 }]);
    expect(findConflicts(jobs, { a: 10, b: 10 })).toEqual([]);
  });
});

describe("assistantToolScope", () => {
  it("escrita pura não leva ferramentas (pt/en/es)", () => {
    expect(assistantToolScope("Escreva uma legenda curta sobre café com 2 hashtags")).toBe("none");
    expect(assistantToolScope("Write a short Instagram caption about coffee with 2 hashtags")).toBe("none");
    expect(assistantToolScope("Escribe una descripción breve para un Reel con 2 hashtags")).toBe("none");
  });
  it("perguntas sobre dados usam só leitura", () => {
    expect(assistantToolScope("Quais contas sociais estão conectadas?")).toBe("read");
    expect(assistantToolScope("Como foram meus resultados no último mês?")).toBe("read");
    expect(assistantToolScope("Escreva uma legenda para o meu rascunho da fila")).toBe("read");
    expect(assistantToolScope("Como funciona o Calendário?")).toBe("read");
  });
  it("pedidos de mudança liberam as ferramentas de preparo", () => {
    expect(assistantToolScope("Pause a campanha mais recente")).toBe("all");
    expect(assistantToolScope("Reagende os posts de amanhã")).toBe("all");
    expect(assistantToolScope("Prepare a atualização da legenda")).toBe("all");
    expect(assistantToolScope("Cancel the failed jobs")).toBe("all");
    expect(assistantToolScope("Crea una campaña con mis videos")).toBe("all");
    expect(assistantToolScope("sim", "Posso preparar a proposta para você confirmar?")).toBe("all");
  });
});
