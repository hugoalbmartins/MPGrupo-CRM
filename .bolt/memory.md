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
- Emissão de autos não exige vendas a pagar: parceiro com chargebacks pendentes é elegível para auto, mesmo sem vendas ativas no período. Aplica-se à emissão individual e em massa ("Emitir PDFs"). Auto sai com tabela de chargebacks e valores a descontar/liquidar.
- Definição de sistema `commission_report_email_enabled` (página Definições de Email) controla o envio de emails de autos; com o interruptor desligado, o auto é gerado/registrado/disponível para download mas nenhum email é enviado.
- Na validação de ativações, vendas duais (luz+gás) usam campos separados `electricity_activation_date`/`gas_activation_date` (e flags `electricity_activated`/`gas_activated`): linha com CPE preenche a data da eletricidade, linha com CUI a do gás, linha com ambos preenche os dois. A data geral da venda também fica preenchida.
- Unicidade de configurações de comissão: constraint `unique_commission_config_complete` recriada para incluir `power_value`, permitindo configurações distintas por potência para a mesma operadora/parceiro.
- Novo ciclo de pagamento de comissões (fora de autos):
  - Filtro nos Filtros Avançados de Vendas: "Pago Operadora" (Todos/Pago/Não Pago).
  - Seleção de vendas (individual ou em massa) com duas ações: "Paga Operadora" (marca pagamento pela operadora, com data de hoje) e "Paga Parceiro (sem auto)" (comissão paga manualmente ao parceiro).
  - Vendas marcadas "paga ao parceiro (manual)" ficam excluídas de todos os percursos de autos — emissão individual, emissão em massa e exportação Excel — via filtros em frontend e funções SQL (`paid_to_partner`).
  - Chargebacks pendentes podem ser marcados "Já Descontado" no detalhe da venda (reversível com "Reverter"); chargebacks descontados manualmente deixam de constar nos autos seguintes, incluindo na consulta de pendentes da emissão em massa.

## Open questions & assumptions

- Autos emitidos antes da correção de chargebacks podem ficar incompletos — podem precisar de ser eliminados e reemitidos manualmente (ex.: Leiritrix, Outubro/2025 — 2 chargebacks pendentes de €62,50 + chargeback de €600 de venda já paga).
- Regras sobre quando um chargeback é deduzido vs. cobrado como linha separada foram inferidas dos casos existentes; confirmar se há outros tipos de chargeback.
- Confirmar se a definição de emails deve distinguir autos individuais vs. emissão em massa.
- Verificar se a constraint de unicidade por potência cobre todos os casos de configurações parciais (ex.: mistura de linhas com e sem potência para a mesma operadora).
- Novo fluxo de pagamento manual (seleção, "Paga Parceiro (sem auto)", chargebacks descontados) não foi testado na interface — validar em ambiente real, incluindo exclusão de vendas/chargebacks marcados no auto do mês seguinte.
- Confirmar se vendas "pagas ao parceiro (manual)" devem permanecer visíveis em relatórios históricos de autos já emitidos.