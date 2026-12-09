# Project memory

## Product intent & audience

- Plataforma de gestão de parcerias/comissões em Portugal (moeda €, datas em formato português): gere parceiros, vendas, chargebacks e "autos" (documentos de reconciliação mensal de comissões por parceiro).
- Utilizadores consultam autos mensais que incluem vendas e linhas de chargeback associadas a cada parceiro.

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

## Open questions & assumptions

- Autos emitidos antes da correção podem ficar incompletos (chargebacks não associados) — podem precisar de ser eliminados e reemitidos manualmente (ex.: Leiritrix, Outubro/2025).
- Regras de negócio sobre quando um chargeback é deduzido vs. cobrado como linha separada foram inferidas dos casos existentes; confirmar se há outros tipos de chargeback.