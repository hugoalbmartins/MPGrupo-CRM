/*
# Guardar password do email financeiro usado no envio de autos

1. Resumo
- O envio de autos (função edge `send-commission-report-email`) lê a password SMTP
  exclusivamente do segredo de servidor `SMTP_PASS`, que não pode ser alterado pela
  aplicação. O utilizador pediu para corrigir a password da conta
  financeira@mpgrupo.pt usada no envio de autos.

2. Alterações de dados
- Cria (ou substitui o valor de) a definição de sistema `commission_report_smtp`
  com a conta financeira e a nova password:
  - smtp_user: financeira@mpgrupo.pt
  - smtp_pass: XvlRG46n2n+o
  - idempotente via ON CONFLICT.

3. Segurança
- A tabela `system_settings` já tem RLS ativa com políticas de leitura/escrita
  reservadas a administradores; a nova linha fica abrangida pelas mesmas políticas.
- Nenhuma política ou grant é alterada.
*/

INSERT INTO system_settings (setting_key, setting_value)
VALUES (
  'commission_report_smtp',
  '{"smtp_user": "financeira@mpgrupo.pt", "smtp_pass": "XvlRG46n2n+o"}'::jsonb
)
ON CONFLICT (setting_key) DO UPDATE
SET setting_value = EXCLUDED.setting_value,
    updated_at = now();
