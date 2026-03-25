import fs from 'node:fs';
import path from 'node:path';
import qrcode from 'qrcode-terminal';
import { Client, LocalAuth } from 'whatsapp-web.js';

const ROOT = process.cwd();
const CONFIG_PATH = path.join(ROOT, 'data', 'config.json');
const STATE_PATH = path.join(ROOT, 'data', 'state.json');

const runtime = {
  config: loadJson(CONFIG_PATH),
  state: loadJson(STATE_PATH),
  pendingByChat: new Map(),
  duplicateCache: new Map(),
};

const client = new Client({
  authStrategy: new LocalAuth({ clientId: 'mtxbot' }),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  },
});

client.on('qr', (qr) => {
  console.log('Escaneie o QR Code para autenticar:');
  qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
  console.log('✅ MTX Bot conectado e pronto.');
});

client.on('auth_failure', (msg) => {
  console.error('❌ Falha de autenticação:', msg);
});

client.on('disconnected', (reason) => {
  console.warn('⚠️ Cliente desconectado:', reason);
});

client.on('message', async (message) => {
  try {
    if (!message.body) return;

    if (isDuplicate(message)) return;

    if (isCommand(message)) {
      await handleCommand(message);
      return;
    }

    await handleIncomingMessage(message);
  } catch (error) {
    console.error('Erro ao processar mensagem:', error);
  }
});

watchConfigFile();
client.initialize();

function loadJson(filePath) {
  if (!fs.existsSync(filePath)) return {};
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function saveState() {
  runtime.state.updatedAt = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(runtime.state, null, 2));
}

function watchConfigFile() {
  fs.watchFile(CONFIG_PATH, { interval: 1000 }, () => {
    try {
      runtime.config = loadJson(CONFIG_PATH);
      console.log('🔁 Configuração recarregada em tempo real.');
    } catch (error) {
      console.error('Erro ao recarregar configuração:', error);
    }
  });
}

function normalize(text) {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isCommand(message) {
  return message.fromMe && normalize(message.body).startsWith('!');
}

function isDuplicate(message) {
  const key = `${message.from}:${message.body}:${message.timestamp}`;
  if (runtime.duplicateCache.has(key)) return true;

  runtime.duplicateCache.set(key, Date.now());
  const maxEntries = runtime.config.duplicateCacheMax || 800;
  if (runtime.duplicateCache.size > maxEntries) {
    const firstKey = runtime.duplicateCache.keys().next().value;
    runtime.duplicateCache.delete(firstKey);
  }
  return false;
}

async function handleCommand(message) {
  const [rawCommand, ...args] = normalize(message.body).split(' ');
  const chat = await message.getChat();

  switch (rawCommand) {
    case '!on':
      runtime.config.enabled = true;
      persistConfig();
      return chat.sendMessage('✅ Bot ativado.');
    case '!off':
      runtime.config.enabled = false;
      persistConfig();
      return chat.sendMessage('⏸️ Bot desativado.');
    case '!ocupado':
      runtime.config.availability = 'ocupado';
      persistConfig();
      return chat.sendMessage('🚫 Status alterado para OCUPADO.');
    case '!livre':
      runtime.config.availability = 'livre';
      persistConfig();
      return chat.sendMessage('🟢 Status alterado para LIVRE.');
    case '!peguei':
      runtime.config.availability = 'ocupado';
      runtime.state.confirmedRides += 1;
      clearPendingForChat(chat.id._serialized);
      saveState();
      persistConfig();
      return chat.sendMessage('🏁 Corrida confirmada. Bot pausado (ocupado).');
    case '!status':
      return chat.sendMessage(buildStatusMessage());
    case '!mode':
      if (!args[0] || !['groups', 'private', 'all'].includes(args[0])) {
        return chat.sendMessage('Uso: !mode groups|private|all');
      }
      runtime.config.listenMode = args[0];
      persistConfig();
      return chat.sendMessage(`🎯 Escuta alterada para: ${args[0]}`);
    case '!chance':
      if (!args[0] || Number.isNaN(Number(args[0]))) {
        return chat.sendMessage('Uso: !chance 0.0 até 1.0');
      }
      runtime.config.responseChance = clamp(Number(args[0]), 0, 1);
      persistConfig();
      return chat.sendMessage(`🎲 Chance atual: ${runtime.config.responseChance}`);
    case '!tipo':
    case '!modo':
      if (!args[0] || !['mtx', 'ponto'].includes(args[0])) {
        return chat.sendMessage('Uso: !modo mtx|ponto');
      }
      runtime.config.mode = args[0];
      persistConfig();
      return chat.sendMessage(`⚙️ Modo alterado para ${args[0]}`);
    case '!reload':
      runtime.config = loadJson(CONFIG_PATH);
      return chat.sendMessage('🔁 Configuração recarregada.');
    default:
      return;
  }
}

async function handleIncomingMessage(message) {
  if (message.fromMe) return;
  if (!runtime.config.enabled) return;
  if (runtime.config.availability !== 'livre') return;

  const chat = await message.getChat();
  if (!shouldListenChat(chat)) return;

  const body = normalize(message.body);

  if (chat.isGroup && someoneElseGrabbed(body)) {
    cancelScheduledResponse(chat.id._serialized, true);
    return;
  }

  if (!isPotentialRide(body)) return;
  if (containsNegative(body)) return;

  const now = Date.now();
  if (now - (runtime.state.lastResponseAt || 0) < (runtime.config.cooldownMs || 10000)) {
    return;
  }

  runtime.state.attempts += 1;

  if (Math.random() > (runtime.config.responseChance ?? 0.8)) {
    runtime.state.skippedByChance += 1;
    saveState();
    return;
  }

  scheduleResponse(message, chat, body);
}

function shouldListenChat(chat) {
  const mode = runtime.config.listenMode || 'groups';
  if (mode === 'all') return true;
  if (mode === 'groups') return chat.isGroup;
  if (mode === 'private') return !chat.isGroup;
  return false;
}

function isPotentialRide(normalizedBody) {
  const keywords = runtime.config.positiveKeywords || [];
  return keywords.some((word) => normalizedBody.includes(normalize(word)));
}

function containsNegative(normalizedBody) {
  const negative = runtime.config.negativeKeywords || [];
  return negative.some((word) => normalizedBody.includes(normalize(word)));
}

function someoneElseGrabbed(normalizedBody) {
  const pickupSignals = runtime.config.pickupSignals || [];
  return pickupSignals.some((signal) => normalizedBody === normalize(signal));
}

function scheduleResponse(message, chat, normalizedBody) {
  const chatId = chat.id._serialized;
  cancelScheduledResponse(chatId, false);

  const messageDelay = Math.min(
    runtime.config.maxDelayMs || 4500,
    (runtime.config.baseDelayMs || 800) + normalizedBody.length * 25,
  );

  const distraction =
    Math.random() < (runtime.config.distractionChance ?? 0.1)
      ? randomBetween(
          runtime.config.distractionExtraMs?.[0] ?? 1200,
          runtime.config.distractionExtraMs?.[1] ?? 3200,
        )
      : 0;

  const totalDelay = messageDelay + distraction + randomBetween(150, 1000);

  const timeout = setTimeout(async () => {
    try {
      if (!runtime.config.enabled || runtime.config.availability !== 'livre') return;
      await simulatePresence(chat);

      const response = pickResponse(runtime.config.mode);
      await chat.sendMessage(response);

      runtime.state.responsesSent += 1;
      runtime.state.lastResponseAt = Date.now();
      saveState();
    } catch (error) {
      console.error('Falha ao enviar resposta automática:', error);
    } finally {
      runtime.pendingByChat.delete(chatId);
    }
  }, totalDelay);

  runtime.pendingByChat.set(chatId, {
    timeout,
    createdAt: Date.now(),
    triggerMessageId: message.id?._serialized,
  });

  setTimeout(() => {
    if (runtime.pendingByChat.has(chatId)) {
      runtime.pendingByChat.delete(chatId);
    }
  }, totalDelay + (runtime.config.monitorWindowMs || 3500));
}

function cancelScheduledResponse(chatId, byCompetitor) {
  const pending = runtime.pendingByChat.get(chatId);
  if (!pending) return;

  clearTimeout(pending.timeout);
  runtime.pendingByChat.delete(chatId);

  if (byCompetitor) {
    runtime.state.cancelledByOthers += 1;
    saveState();
  }
}

function clearPendingForChat(chatId) {
  cancelScheduledResponse(chatId, false);
}

function pickResponse(mode = 'mtx') {
  const pool = runtime.config.responses?.[mode] || runtime.config.responses?.mtx || ['eu'];
  return pool[Math.floor(Math.random() * pool.length)];
}

async function simulatePresence(chat) {
  const [min, max] = runtime.config.typingSimulationMs || [500, 1500];
  await chat.sendStateTyping();
  await sleep(randomBetween(min, max));
  await chat.clearState();
}

function buildStatusMessage() {
  const attempts = runtime.state.attempts || 0;
  const confirmed = runtime.state.confirmedRides || 0;
  const responsesSent = runtime.state.responsesSent || 0;
  const successRate = attempts > 0 ? ((confirmed / attempts) * 100).toFixed(1) : '0.0';

  return [
    '📊 *Status do MTX Bot*',
    `• Bot: ${runtime.config.enabled ? 'ON' : 'OFF'}`,
    `• Disponibilidade: ${runtime.config.availability}`,
    `• Modo: ${runtime.config.mode}`,
    `• Escuta: ${runtime.config.listenMode}`,
    `• Chance: ${runtime.config.responseChance}`,
    `• Tentativas: ${attempts}`,
    `• Respostas enviadas: ${responsesSent}`,
    `• Corridas confirmadas: ${confirmed}`,
    `• Canceladas por terceiros: ${runtime.state.cancelledByOthers || 0}`,
    `• Taxa de sucesso: ${successRate}%`,
  ].join('\n');
}

function persistConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(runtime.config, null, 2));
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
