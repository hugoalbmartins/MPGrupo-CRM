# Project memory

## Product intent & audience

- Plataforma de gestão de parcerias/comissões em Portugal (moeda €, datas em formato português): gere parceiros, vendas, chargebacks e "autos" (documentos de reconciliação mensal de comissões por parceiro).
- Inclui validação de ativações: carregamento de ficheiros Excel de operadoras com linhas que reportam ativações, emparelhadas a vendas por CPE, CUI ou REQ.

## Brand personality & voice

- Comunicação em português (pt-PT), tom técnico e claro, com diagnóstico antes da solução.

## Visual design & UX direction

- Autos exibem linhas de venda com destaque visual (amarelo) para valores líquidos de chargeback.
- Erros na geração de autos devem apresentar mensagens de erro visíveis ao utilizador — falhas silenciosas/janelas em branco são inaceitáveis.

## Decisions, constraints & rationale

- Framework: Vite + React.
- Vendas com chargeback "ainda não pago" aparecem uma só vez no auto, com comissão já líquida do chargeback — evita duplicação e inflação de totais.
- Chargebacks sobre vendas já pagas em autos anteriores aparecem como linha própria (valor total, ex.: €600).
- Serviço de chargebacks consulta a base de dados por campos existentes (um nome de campo inválido causava falha sempre na listagem por parceiro).
- Geração de autos deve ser resiliente: envolver em tratamento de erros com mensagem clara.
- Emissão de autos não exige vendas a pagar: parceiro com chargebacks pendentes (não liquidados em auto anterior) é elegível para auto, mesmo sem vendas ativas no período. Aplica-se à emissão individual e em massa ("Emitir PDFs"). Auto sai com tabela de chargebacks e valores a descontar/liquidar.
- Existe definição de sistema `commission_report_email_enabled` (página Definições de Email) que controla o envio de emails de autos a parceiros; a função de servidor de envio deve respeitá-la. Com o interruptor desligado, o auto é gerado/registrado/disponível para download mas nenhum email é enviado (nem cópias ocultas).
- Na validação de ativações, vendas duais (luz+gás) usam campos separados `electricity_activation_date`/`gas_activation_date` (e flags `electricity_activated`/`gas_activated`): linha com CPE preenche a data da eletricidade, linha com CUI a do gás, linha com ambos preenche os dois — evita que a última linha do Excel sobreponha a data da primeira. A data geral da venda também fica preenchida.

## Open questions & assumptions

- Autos emitidos antes da correção de chargebacks podem ficar incompletos — podem precisar de ser eliminados e reemitidos manualmente (ex.: Leiritrix, Outubro/2025 — caso de teste do auto só com chargebacks: 2 chargebacks pendentes de €62,50 + chargeback de €600 de venda já paga).
- Regras de negócio sobre quando um chargeback é deduzido vs. cobrado como linha separada foram inferidas dos casos existentes; confirmar se há outros tipos de chargeback.
- Confirmar se a definição de emails deve distinguir autos individuais vs. emissão em massa.