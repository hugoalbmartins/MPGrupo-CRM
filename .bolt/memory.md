# Project memory

## Product intent & audience

- Plataforma de gestão de parcerias/comissões em Portugal (moeda €, datas em formato português): gere parceiros, vendas, chargebacks e "autos" (documentos de reconciliação mensal de comissões por parceiro).
- Inclui validação de ativações: carregamento de ficheiros Excel de operadoras com linhas que reportam ativações, emparelhadas a vendas por CPE, CUI ou REQ.
- Configuração de comissões por operadora de energia pode variar por potência contratada (ex.: 6,9 / 10,35 kVA) além de operadora e parceiro.

## Brand personality & voice

- Comunicação em português (pt-PT), tom técnico e claro, com diagnóstico antes da solução.

## Visual design & UX direction

- Autos exibem linhas de venda com destaque visual (amarelo) para valores líquidos de chargeback.
- Erros devem apresentar mensagens visíveis ao utilizador — falhas silenciosas/janelas em branco são inaceitáveis.
- Vendas com pagamento manual ao parceiro mostram selo "Pago Parceiro (manual)"; chargebacks descontados manualmente identificados como "Descontado manualmente".
- Ações em massa na página de Vendas aparecem numa barra junto ao contador de vendas, só quando há seleção; caixas de seleção visíveis para admin/BO.

## Decisions, constraints & rationale

- Framework: Vite + React.
- Vendas com chargeback "ainda não pago" aparecem uma só vez no auto, com comissão já líquida do chargeback — evita duplicação e inflação de totais.
- Chargebacks sobre vendas já pagas em autos anteriores aparecem como linha própria (valor total, ex.: €600).
- Serviço de chargebacks consulta a base de dados por campos existentes (um nome de campo inválido causava falha sempre na listagem por parceiro).
- Geração de autos deve ser resiliente: envolver em tratamento de erros com mensagem clara.
- Emissão de autos não exige vendas a pagar: parceiro com chargebacks pendentes é elegível para auto, mesmo sem vendas ativas no período (individual e em massa). Auto sai com tabela de chargebacks e valores a descontar/liquidar.
- Definição de sistema `commission_report_email_enabled` (página Definições de Email) controla o envio de emails de autos; desligada, o auto é gerado/registrado/disponível mas nenhum email é enviado.
- Envio de emails de autos:
  - Credenciais SMTP dedicadas guardadas na base de dados na definição `commission_report_smtp` (conta financeira@mpgrupo.pt; password apenas em configuração protegida por RLS de admin, nunca em código). Tem prioridade sobre os segredos de servidor das edge functions (`SMTP_USER`/`SMTP_PASS`), que não são geríveis pela aplicação.
  - Quando estas credenciais existem, o envio força SMTP do mail.mpgrupo.pt (deixa de tentar Resend primeiro) e o remetente é a própria conta financeira — evita rejeição do servidor por divergência remetente/credenciais; `from` hardcoded foi removido do payload.
  - Edge functions reimplantadas com estas alterações; segredos antigos mantidos intactos como fallback.
- Na validação de ativações, vendas duais (luz+gás) usam campos separados `electricity_activation_date`/`gas_activation_date` (e flags `electricity_activated`/`gas_activated`): linha com CPE preenche eletricidade, linha com CUI o gás, linha com ambos preenche os dois. A data geral da venda também fica preenchida.
- Unicidade de configurações de comissão: constraint `unique_commission_config_complete` inclui `power_value`, permitindo configurações distintas por potência para a mesma operadora/parceiro.
- Novo ciclo de pagamento de comissões (fora de autos):
  - Filtro nos Filtros Avançados de Vendas: "Pago Operadora" (Todos/Pago/Não Pago).
  - Ações na seleção de vendas: "Paga Operadora" (com data de hoje) e "Paga Parceiro (sem auto)".
  - Vendas "paga ao parceiro (manual)" ficam excluídas de todos os percursos de autos (individual, massa, exportação Excel) via filtros em frontend e funções SQL (`paid_to_partner`).
  - Chargebacks pendentes podem ser marcados "Já Descontado" no detalhe da venda (reversível com "Reverter"); deixam de constar nos autos seguintes, incluindo na consulta de pendentes da emissão em massa.

## Open questions & assumptions

- Autos emitidos antes da correção de chargebacks podem ficar incompletos — podem precisar de ser eliminados e reemitidos manualmente (ex.: Leiritrix, Outubro/2025).
- Regras de dedução vs. linha separada de chargebacks inferidas dos casos existentes; confirmar se há outros tipos.
- Confirmar se a definição de emails deve distinguir autos individuais vs. em massa.
- Verificar se a constraint de unicidade por potência cobre misturas de linhas com e sem potência para a mesma operadora/parceiro.
- Novo fluxo de pagamento manual não testado na interface — validar, incluindo exclusão no auto do mês seguinte.
- Confirmar se vendas "pagas ao parceiro (manual)" devem permanecer visíveis em relatórios históricos de autos já emitidos.
- Novo fluxo SMTP (configuração `commission_report_smtp`) ainda não validado com envio real: confirmar que o email de auto chega enviado por financeira@mpgrupo.pt e que a palavra-passe indicada está ativa na caixa de correio.