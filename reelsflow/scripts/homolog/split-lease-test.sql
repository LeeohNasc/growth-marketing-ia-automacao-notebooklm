-- Teste da migration 62 (concessão de exportação da Tela Dividida). Roda dentro de uma transação
-- e termina em ROLLBACK: não deixa nenhuma alteração. Usa o primeiro projeto de Tela Dividida de
-- um workspace e um membro editor dele. Saída: linhas PASSOU/FALHOU (RAISE NOTICE).
begin;
create temp table _alvo on commit drop as
  select s.id as project, m.user_id as uid
    from public.split_projects s
    join public.workspace_members m on m.workspace_id = s.workspace_id and m.role in ('owner', 'admin', 'editor')
   order by s.created_at limit 1;
grant select on _alvo to authenticated;
select set_config('request.jwt.claim.sub', (select uid::text from _alvo), true),
       set_config('request.jwt.claims', json_build_object('sub', (select uid from _alvo), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$
declare v_p uuid := (select project from _alvo);
  a uuid := '00000000-0000-4000-8000-00000000000a'; b uuid := '00000000-0000-4000-8000-00000000000b';
  ok boolean; st text;
  procedure_ok text;
begin
  -- 1. dispositivo A inicia
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  raise notice '% 1. A inicia a exportação', 'PASSOU';
  -- 2. dispositivo B tenta ao mesmo tempo: recusado
  begin
    perform public.set_split_render_state(v_p, 'rendering', null, b);
    raise notice 'FALHOU 2. B iniciou junto com A';
  exception when sqlstate '55P03' then raise notice 'PASSOU 2. B é recusado enquanto A exporta (55P03)';
  end;
  -- 3. cliente antigo sem concessão também é recusado
  begin
    perform public.set_split_render_state(v_p, 'rendering');
    raise notice 'FALHOU 3. chamada sem concessão iniciou junto com A';
  exception when sqlstate '55P03' then raise notice 'PASSOU 3. chamada sem concessão é recusada';
  end;
  -- 4. falha atrasada de B não derruba A
  perform public.set_split_render_state(v_p, 'error', 'x', b);
  select render_status::text into st from public.split_projects where id = v_p;
  raise notice '% 4. erro vindo de B não interrompe A (status=%)', case when st = 'rendering' then 'PASSOU' else 'FALHOU' end, st;
  -- 5. A renova; B não consegue renovar
  ok := public.renew_split_render(v_p, a);
  raise notice '% 5a. A renova a concessão', case when ok then 'PASSOU' else 'FALHOU' end;
  ok := public.renew_split_render(v_p, b);
  raise notice '% 5b. B não renova a concessão de A', case when not ok then 'PASSOU' else 'FALHOU' end;
  -- 6. A falha: libera na hora e B pode tentar
  perform public.set_split_render_state(v_p, 'error', 'falha simulada', a);
  perform public.set_split_render_state(v_p, 'rendering', null, b);
  raise notice 'PASSOU 6. depois da falha de A, B inicia uma nova tentativa imediatamente';
  -- 7. B "trava" (aba fechada): concessão expira; A pode tentar depois de 120 s
  reset role;
  update public.split_projects set render_started_at = now() - interval '121 seconds' where id = v_p;
  execute 'set local role authenticated';
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  raise notice 'PASSOU 7. concessão abandonada expira e A retoma (sem bloqueio permanente)';
  ok := public.renew_split_render(v_p, b);
  raise notice '% 7b. B, que expirou, não recupera a concessão', case when not ok then 'PASSOU' else 'FALHOU' end;
  -- 8. antes de 120 s a concessão abandonada ainda protege
  reset role;
  update public.split_projects set render_started_at = now() - interval '100 seconds' where id = v_p;
  execute 'set local role authenticated';
  begin
    perform public.set_split_render_state(v_p, 'rendering', null, b);
    raise notice 'FALHOU 8. B assumiu antes da expiração';
  exception when sqlstate '55P03' then raise notice 'PASSOU 8. antes de 120 s a concessão ainda protege';
  end;
  -- 9. mesmo dispositivo pode reiniciar (ex.: recarregou a página)
  perform public.set_split_render_state(v_p, 'rendering', null, a);
  raise notice 'PASSOU 9. o mesmo navegador pode reiniciar a própria exportação';
  -- 10. cancelamento libera e limpa a concessão
  perform public.set_split_render_state(v_p, 'draft', null, a);
  reset role;
  select render_status::text || '/' || coalesce(render_lease::text, 'null') into st from public.split_projects where id = v_p;
  raise notice '% 10. cancelar libera (status/concessão=%)', case when st = 'draft/null' then 'PASSOU' else 'FALHOU' end, st;
  -- 11. a concessão não pode ser escrita diretamente pelo usuário
  execute 'set local role authenticated';
  begin
    update public.split_projects set render_lease = b where id = v_p;
    raise notice 'FALHOU 11. usuário alterou render_lease diretamente';
  exception when insufficient_privilege then raise notice 'PASSOU 11. render_lease não é gravável pelo usuário';
  end;
end $$;
rollback;
