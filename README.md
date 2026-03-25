# MTX Bot (WhatsApp para Mototáxi)

Bot em Node.js com `whatsapp-web.js` para ajudar mototaxistas a capturar corridas em grupos e no privado com comportamento configurável e mais humano.

## Funcionalidades

- Detecção de corridas por palavras-chave configuráveis.
- Filtro de mensagens negativas (cancelamento / corrida já assumida).
- Resposta automática com variações naturais (`eu`, `eu vou`, `eu pego`, etc.).
- Chance configurável de resposta (`0.0` a `1.0`) para reduzir padrão robótico.
- Delay inteligente por tamanho da mensagem + distração aleatória.
- Cancelamento de resposta se outro mototaxista responder antes.
- Comandos rápidos no próprio WhatsApp para controle manual.
- Métricas de tentativas, respostas, corridas confirmadas e taxa de sucesso.
- Persistência local em JSON (`data/config.json` e `data/state.json`).
- Reload de configuração em tempo real sem reiniciar o processo.
- Modo `mtx` (competitivo) e modo `ponto` (atendimento básico).
- Escuta em `groups`, `private` ou `all`.
- Cooldown entre respostas para evitar spam.
- Cache de duplicados para evitar respostas repetidas.
- Simulação de presença/typing antes da resposta (comportamento mais orgânico).

## Requisitos

- Node.js 20+
- WhatsApp com sessão ativa para autenticação via QR Code

## Instalação

```bash
npm install
npm start
```

Na primeira execução, escaneie o QR code no terminal.

## Comandos pelo WhatsApp

> Os comandos são lidos quando enviados pela própria conta autenticada (`fromMe`).

- `!on` / `!off`: ativa ou desativa o bot.
- `!ocupado` / `!livre`: alterna disponibilidade.
- `!peguei`: confirma corrida, incrementa métrica e marca ocupado.
- `!status`: mostra métricas e estado atual.
- `!mode groups|private|all`: define escopo de escuta.
- `!chance 0.8`: ajusta chance de resposta.
- `!modo mtx|ponto`: troca o perfil de operação.
- `!reload`: recarrega `config.json` em runtime.

## Configuração principal (`data/config.json`)

- `positiveKeywords`: gatilhos de corrida.
- `negativeKeywords`: bloqueios (já peguei, cancelado etc.).
- `pickupSignals`: mensagens que indicam que alguém já pegou a corrida.
- `responseChance`: probabilidade de responder.
- `cooldownMs`: intervalo mínimo entre respostas automáticas.
- `typingSimulationMs`: janela para simulação de digitação.
- `responses.mtx` e `responses.ponto`: variações por modo.

## Observação importante

Automação em plataformas de mensagem pode violar termos de uso dependendo de como for aplicada. Use com responsabilidade, avalie riscos de bloqueio de conta e só opere com consentimento do usuário proprietário da conta.

## Estrutura

```text
.
├── src/index.js
├── data/config.json
├── data/state.json
└── package.json
```
