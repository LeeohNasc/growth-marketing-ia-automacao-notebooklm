-- Rollback da migration 34. Seguro a qualquer momento: o worker detecta a ausência da função (42883) e volta ao
-- caminho anterior (que tem a corrida documentada na migration 34).
drop function if exists app.complete_campaign_if_done(uuid, timestamptz);
