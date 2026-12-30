# Instruções para agentes

Este repositório é a skill `modern-roblox-guidance`: guias em `skills/modern-roblox-guidance/guides/<categoria>/`, um CLI de busca e scripts de validação.

O trabalho principal é auditar o **conteúdo** dos guias: o que está incorreto, desatualizado ou faltando.

## Regras

- Responder em português.
- Não alterar arquivos sem autorização. Commit e push só quando pedidos.
- Só entra no guia informação com fonte oficial, sem inferência. Conselho próprio vai marcado como *Recommendation*.
- Relato de comunidade e bug do DevForum não entram, porque podem já ter sido corrigidos. Não contornar bloqueios anti-bot.
- Nenhuma informação pode se perder nem ficar menos clara ao reescrever.
- Não esconder erro de exemplo com `luau skip`.
- Avisar quando tomar um atalho ou deixar algo sem verificar.
- Conferir cada apontamento no arquivo real antes de agir.

## Fontes

- Documentação: `https://raw.githubusercontent.com/Roblox/creator-docs/main/content/en-us/...` (guias, e `reference/engine/{classes,enums,datatypes,libraries,globals}/<Nome>.yaml`).
- API: `.cache/roblox/API-Dump.json` e `.cache/roblox/globalTypes.d.luau` (gerados por `npm run fetch:roblox`).
- Linguagem: `luau.org` (repositório `luau-lang/site`).
- Bibliotecas do ecossistema: o repositório oficial de cada uma, na versão que o guia cita.

Quando a documentação atual e um anúncio antigo divergem, conferir no histórico de commits qual é mais recente.

## Fluxo de auditoria de um guia

1. Ler o guia inteiro e a entrada dele em `npm run validate:drift`.
2. Ler as fontes e conferir cada afirmação e o código de exemplo.
3. Mostrar os achados **antes de editar**, separando: errado ou impreciso, sem fonte, lacunas e confirmado.
4. Depois de aprovado, editar e rodar `npm run validate:all`.
5. Conferir o diff em dois sentidos:
   - cada linha removida: para onde a informação foi, ou por que saiu;
   - cada frase nova ou mantida no trecho editado: qual é a fonte.
6. Chamar um subagente revisor, sem o contexto da auditoria, com o guia antes e depois, as fontes baixadas e estas regras. Ele não edita; responde que informação sumiu, que frase não tem apoio e se há erro no código.
7. Listar **todos** os apontamentos do revisor, cada um como "corrigir" ou "não corrigir, por quê", e esperar a decisão.
8. Atualizar `last-verified`, incluir os links em `## Sources` e commitar quando pedido.

## Limites das verificações

- `validate:all` confere testes, existência das APIs, tipos dos exemplos e datas. Não confere se o texto é verdadeiro.
- O verificador de tipos usa stubs simplificados para bibliotecas do ecossistema. Para código que usa uma delas, checar também contra a biblioteca real.
- `validate:drift` só aponta páginas que mudaram. Um guia sem apontamento ainda pode estar errado.
- Nada é testado no Roblox Studio. Dizer isso quando o comportamento depender de execução.
- `last-verified` significa que o guia foi auditado, não que cada frase tem fonte.
- Cada guia tem no máximo 220 linhas (há teste para isso).
