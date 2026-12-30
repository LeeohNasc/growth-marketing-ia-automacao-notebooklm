-- Variante para o SQL editor/MCP: mesmos testes de split-lease-test.sql; termina em exceção
-- proposital, que aborta a transação inteira (nada fica gravado) e devolve os resultados.
do $$
declare v_p uuid; v_uid uuid; out text := '';
  a uuid := '00000000-0000-4000-8000-00000000000a'; b uuid := '00000000-0000-4000-8000-00000000000b';
  ok boolean; st text;
begin
  select s.id, m.user_id into v_p, v_uid from public.split_projects s join public.workspace_members m on m.workspace_id = s.workspace_id and m.role in ('owner','admin','editor') order by s.created_at limit 1;
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  -- 1. dispositivo A inicia
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  out := out || format('%s 1. A inicia a exportação', 'PASSOU') || E'\n';
  -- 2. dispositivo B tenta ao mesmo tempo: recusado
  begin
    perform public.set_split_render_state(v_p, 'rendering', null, b);
    out := out || format('FALHOU 2. B iniciou junto com A') || E'\n';
  exception when sqlstate '55P03' then out := out || format('PASSOU 2. B é recusado enquanto A exporta (55P03)') || E'\n';
  end;
  -- 3. cliente antigo sem concessão também é recusado
  begin
    perform public.set_split_render_state(v_p, 'rendering');
    out := out || format('FALHOU 3. chamada sem concessão iniciou junto com A') || E'\n';
  exception when sqlstate '55P03' then out := out || format('PASSOU 3. chamada sem concessão é recusada') || E'\n';
  end;
  -- 4. falha atrasada de B não derruba A
  perform public.set_split_render_state(v_p, 'error', 'x', b);
  select render_status::text into st from public.split_projects where id = v_p;
  out := out || format('%s 4. erro vindo de B não interrompe A (status=%s)', case when st = 'rendering' then 'PASSOU' else 'FALHOU' end, st) || E'\n';
  -- 5. A renova; B não consegue renovar
  ok := public.renew_split_render(v_p, a);
  out := out || format('%s 5a. A renova a concessão', case when ok then 'PASSOU' else 'FALHOU' end) || E'\n';
  ok := public.renew_split_render(v_p, b);
  out := out || format('%s 5b. B não renova a concessão de A', case when not ok then 'PASSOU' else 'FALHOU' end) || E'\n';
  -- 6. A falha: libera na hora e B pode tentar
  perform public.set_split_render_state(v_p, 'error', 'falha simulada', a);
  perform public.set_split_render_state(v_p, 'rendering', null, b);
  out := out || format('PASSOU 6. depois da falha de A, B inicia uma nova tentativa imediatamente') || E'\n';
  -- 7. B "trava" (aba fechada): concessão expira; A pode tentar depois de 120 s
  reset role;
  update public.split_projects set render_started_at = now() - interval '121 seconds' where id = v_p;
  execute 'set local role authenticated';
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  out := out || format('PASSOU 7. concessão abandonada expira e A retoma (sem bloqueio permanente)') || E'\n';
  ok := public.renew_split_render(v_p, b);
  out := out || format('%s 7b. B, que expirou, não recupera a concessão', case when not ok then 'PASSOU' else 'FALHOU' end) || E'\n';
  -- 8. antes de 120 s a concessão abandonada ainda protege
  reset role;
  update public.split_projects set render_started_at = now() - interval '100 seconds' where id = v_p;
  execute 'set local role authenticated';
  begin
    perform public.set_split_render_state(v_p, 'rendering', null, b);
    out := out || format('FALHOU 8. B assumiu antes da expiração') || E'\n';
  exception when sqlstate '55P03' then out := out || format('PASSOU 8. antes de 120 s a concessão ainda protege') || E'\n';
  end;
  -- 9. mesmo dispositivo pode reiniciar (ex.: recarregou a página)
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  out := out || format('PASSOU 9. o mesmo navegador pode reiniciar a própria exportação') || E'\n';
  -- 10. cancelamento libera e limpa a concessão
  perform public.set_split_render_state(v_p, 'draft', null, a);
  reset role;
  select render_status::text || '/' || coalesce(render_lease::text, 'null') into st from public.split_projects where id = v_p;
  out := out || format('%s 10. cancelar libera (status/concessão=%s)', case when st = 'draft/null' then 'PASSOU' else 'FALHOU' end, st) || E'\n';
  -- 11. a concessão não pode ser escrita diretamente pelo usuário
  execute 'set local role authenticated';
  begin
    update public.split_projects set render_lease = b where id = v_p;
    out := out || format('FALHOU 11. usuário alterou render_lease diretamente') || E'\n';
  exception when insufficient_privilege then out := out || format('PASSOU 11. render_lease não é gravável pelo usuário') || E'\n';
  end;
  reset role;
  raise exception E'RESULTADO (transação abortada, nada gravado):\n%', out;
end $$;
