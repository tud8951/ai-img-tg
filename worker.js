/**
 * @author: kared
 * @create_date: 2025-05-10 21:15:59
 * @last_editors: kared
 * @last_edit_time: 2025-05-11 01:25:36
 * @description: This Cloudflare Worker script handles image generation.
 */

// import html template
import HTML from './index.html';

// Available models list
const AVAILABLE_MODELS = [
  {
    id: 'stable-diffusion-xl-base-1.0',
    name: 'Stable Diffusion XL Base 1.0',
    description: 'Stability AI SDXL 文生图模型',
    key: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    requiresImage: false
  },
  {
    id: 'flux-1-schnell',
    name: 'FLUX.1 [schnell]',
    description: '精确细节表现的高性能文生图模型',
    key: '@cf/black-forest-labs/flux-1-schnell',
    requiresImage: false
  },
  {
    id: 'dreamshaper-8-lcm',
    name: 'DreamShaper 8 LCM',
    description: '增强图像真实感的 SD 微调模型',
    key: '@cf/lykon/dreamshaper-8-lcm',
    requiresImage: false
  },
  {
    id: 'stable-diffusion-xl-lightning',
    name: 'Stable Diffusion XL Lightning',
    description: '更加高效的文生图模型',
    key: '@cf/bytedance/stable-diffusion-xl-lightning',
    requiresImage: false
  },
  {
    id: 'stable-diffusion-v1-5-img2img',
    name: 'Stable Diffusion v1.5 图生图',
    description: '将输入图像风格化或变换（需要提供图像URL）',
    key: '@cf/runwayml/stable-diffusion-v1-5-img2img',
    requiresImage: true
  },
  {
    id: 'stable-diffusion-v1-5-inpainting',
    name: 'Stable Diffusion v1.5 局部重绘',
    description: '根据遮罩对局部区域进行重绘（需要图像URL，可选遮罩URL）',
    key: '@cf/runwayml/stable-diffusion-v1-5-inpainting',
    requiresImage: true,
    requiresMask: true
  }
];

// Random prompts list
const RANDOM_PROMPTS = [
  'cyberpunk cat samurai graphic art, blood splattered, beautiful colors',
  '1girl, solo, outdoors, camping, night, mountains, nature, stars, moon, tent, twin ponytails, green eyes, cheerful, happy, backpack, sleeping bag, camping stove, water bottle, mountain boots, gloves, sweater, hat, flashlight,forest, rocks, river, wood, smoke, shadows, contrast, clear sky, constellations, Milky Way',
  'masterpiece, best quality, amazing quality, very aesthetic, high resolution, ultra-detailed, absurdres, newest, scenery, anime, anime coloring, (dappled sunlight:1.2), rim light, backlit, dramatic shadow, 1girl, long blonde hair, blue eyes, shiny eyes, parted lips, medium breasts, puffy sleeve white dress, forest, flowers, white butterfly, looking at viewer',
  'frost_glass, masterpiece, best quality, absurdres, cute girl wearing red Christmas dress, holding small reindeer, hug, braided ponytail, sidelocks, hairclip, hair ornaments, green eyes, (snowy forest, moonlight, Christmas trees), (sparkles, sparkling clothes), frosted, snow, aurora, moon, night, sharp focus, highly detailed, abstract, flowing',
  '1girl, hatsune miku, white pupils, power elements, microphone, vibrant blue color palette, abstract,abstract background, dreamlike atmosphere, delicate linework, wind-swept hair, energy, masterpiece, best quality, amazing quality',
  'cyberpunk cat(neon lights:1.3) clutter,ultra detailed, ctrash, chaotic, low light, contrast, dark, rain ,at night ,cinematic , dystopic, broken ground, tunnels, skyscrapers',
  'Cyberpunk catgirl with purple hair, wearing leather and latex outfit with pink and purple cheetah print, holding a hand gun, black latex brassiere, glowing blue eyes with purple tech sunglasses, tail, large breasts, glowing techwear clothes, handguns, black leather jacket, tight shiny leather pants, cyberpunk alley background, Cyb3rWar3, Cyberware',
  'a wide aerial view of a floating elven city in the sky, with two elven figures walking side by side across a glowing skybridge, the bridge arching between tall crystal towers, surrounded by clouds and golden light, majestic and serene atmosphere, vivid style, magical fantasy architecture',
  'masterpiece, newest, absurdres,incredibly absurdres, best quality, amazing quality, very aesthetic, 1girl, very long hair, blonde, multi-tied hair, center-flap bangs, sunset, cumulonimbus cloud, old tree,sitting in tree, dark blue track suit, adidas, simple bird',
  'beautiful girl, breasts, curvy, looking down scope, looking away from viewer, laying on the ground, laying ontop of jacket, aiming a sniper rifle, dark braided hair, backwards hat, armor, sleeveless, arm sleeve tattoos, muscle tone, dogtags, sweaty, foreshortening, depth of field, at night, night, alpine, lightly snowing, dusting of snow, Closeup, detailed face, freckles',
];

function getAccessPassword(env) {
  return typeof env.ACCESS_PASSWORD === 'string' && env.ACCESS_PASSWORD.trim()
    ? env.ACCESS_PASSWORD
    : null;
}

const AUTH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60;

async function createAuthToken(password, issuedAt = Math.floor(Date.now() / 1000)) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(String(issuedAt))
  ));
  let binary = '';
  for (const byte of signature) binary += String.fromCharCode(byte);
  const encodedSignature = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${issuedAt}.${encodedSignature}`;
}

async function isAuthCookieValid(request, password) {
  const cookieHeader = request.headers.get('cookie') || '';
  const cookieMatch = cookieHeader.match(/(?:^|;\s*)auth=([^;]+)/);
  if (!cookieMatch) return false;

  const tokenMatch = cookieMatch[1].match(/^(\d+)\.([A-Za-z0-9_-]+)$/);
  if (!tokenMatch) return false;

  const issuedAt = Number(tokenMatch[1]);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now || now - issuedAt >= AUTH_COOKIE_MAX_AGE) {
    return false;
  }

  const encodedSignature = tokenMatch[2];
  const base64Signature = encodedSignature
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(encodedSignature.length / 4) * 4, '=');
  let signature;
  try {
    const binary = atob(base64Signature);
    signature = Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode(tokenMatch[1]));
}

const TELEGRAM_MODELS = AVAILABLE_MODELS.filter(model => !model.requiresImage);

async function telegramApi(env, method, payload) {
  const isFormData = typeof FormData !== 'undefined' && payload instanceof FormData;
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: isFormData ? {} : { 'Content-Type': 'application/json' },
    body: isFormData ? payload : JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(`Telegram ${method} failed: ${result.description || response.statusText}`);
  }
  return result.result;
}

async function sendTelegramMessage(env, chatId, text, replyMarkup) {
  return telegramApi(env, 'sendMessage', {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

async function editTelegramMessage(env, chatId, messageId, text, replyMarkup) {
  return telegramApi(env, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

function telegramButtons(buttons) {
  return {
    inline_keyboard: buttons.map(row => row.map(button => ({
      text: button.text,
      callback_data: button.data
    })))
  };
}

async function generateTelegramImage(env, modelId, options) {
  const selectedModel = TELEGRAM_MODELS.find(item => item.id === modelId);
  if (!selectedModel) throw new Error('选择的图片模型不可用');

  let inputs;
  if (modelId === 'flux-1-schnell') {
    let steps = Number(options.num_steps) || 6;
    if (steps >= 8) steps = 8;
    else if (steps <= 4) steps = 4;
    inputs = { prompt: options.prompt, steps };
  } else {
    inputs = {
      prompt: options.prompt,
      negative_prompt: options.negative_prompt || '',
      height: options.height || 1024,
      width: options.width || 1024,
      num_steps: options.num_steps || 20,
      strength: 0.1,
      guidance: 7.5,
      seed: parseInt((Math.random() * 1024 * 1024).toString(), 10)
    };
  }

  const result = await env.AI.run(selectedModel.key, inputs);
  if (modelId === 'flux-1-schnell') {
    const json = result && typeof result === 'object' ? result : JSON.parse(result);
    if (!json.image) throw new Error('FLUX 响应中没有图片数据');
    const binary = atob(json.image);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }

  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (result && typeof result.byteLength === 'number') return new Uint8Array(result);
  return new Uint8Array(await new Response(result).arrayBuffer());
}

async function runTelegramGeneration(env, chatId, model, options) {
  const status = await sendTelegramMessage(env, chatId, '准备生成图片...');
  let succeeded = 0;
  const errors = [];

  for (let index = 0; index < options.num_outputs; index++) {
    await editTelegramMessage(
      env,
      chatId,
      status.message_id,
      `正在生成第 ${index + 1}/${options.num_outputs} 张图片...`
    );

    try {
      const image = new Blob([await generateTelegramImage(env, model, options)], { type: 'image/png' });
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('photo', image, `image-${index + 1}.png`);
      form.append('caption', `第 ${index + 1}/${options.num_outputs} 张`);
      await telegramApi(env, 'sendPhoto', form);
      succeeded++;
    } catch (error) {
      console.error(`Telegram image ${index + 1} generation failed:`, error);
      errors.push(`第 ${index + 1} 张：${error.message}`);
    }
  }

  const summary = succeeded === options.num_outputs
    ? `✅ 生成完成，共发送 ${succeeded} 张图片。`
    : `生成结束：成功 ${succeeded}/${options.num_outputs} 张。${errors.length ? `\n${errors.join('\n')}` : ''}`;
  await editTelegramMessage(env, chatId, status.message_id, summary);
}

async function handleTelegramUpdate(env, update) {
  const message = update.message;
  const callback = update.callback_query;
  const sender = message ? message.from : callback && callback.from;
  const chat = message ? message.chat : callback && callback.message && callback.message.chat;
  if (!sender || !chat || String(sender.id) !== String(env.TELEGRAM_USER_ID) || chat.type !== 'private') {
    return;
  }

  const userId = String(sender.id);
  const boundKey = `telegram:bound:${userId}`;
  const stateKey = `telegram:state:${userId}`;
  const isBound = await env.TELEGRAM_KV.get(boundKey);
  let state = await env.TELEGRAM_KV.get(stateKey, 'json');
  let shouldStart = message && message.text && message.text.trim() === '/start';

  if (callback) {
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: callback.id });
  }

  const messageText = message && typeof message.text === 'string' ? message.text.trim() : '';
  const command = messageText.split(/\s/, 1)[0].split('@')[0];
  if (command === '/about') {
    await sendTelegramMessage(
      env,
      chat.id,
      '🤖 AI 图片生成 Bot\n' +
      '━━━━━━━━━━━━━━\n' +
      '项目：AI Image Generator\n' +
      '制作：BigJackson\n' +
      '版本：v1.0\n' +
      '项目地址：https://github.com/tud8951/ai-img-tg\n\n' +
      '本项目基于 Cloudflare Workers AI，为网页端和 Telegram 提供便捷的 AI 图片生成服务。你可以选择不同的文生图模型、设置生成数量，并查看逐张生成进度。\n\n' +
      '功能介绍：\n' +
      '• 支持 FLUX.1 [schnell]、SDXL、DreamShaper 等文生图模型\n' +
      '• 单次可生成 1–8 张图片\n' +
      '• 支持正向提示词、反向提示词和高级生成选项\n' +
      '• 生成完成后，图片会直接发送到当前聊天\n\n' +
      '使用方法：\n' +
      '/start - 开始生成并按提示完成设置\n' +
      '/about - 查看项目介绍\n' +
      '/cancel - 取消当前操作\n\n' +
      '提示词要求：正向和反向提示词都必须使用英文。'
    );
    return;
  }

  if (messageText === '/cancel') {
    await env.TELEGRAM_KV.delete(stateKey);
    await sendTelegramMessage(env, chat.id, '已取消当前操作。发送 /start 重新开始。');
    return;
  }

  if (!isBound) {
    if (messageText === '/start') {
      await env.TELEGRAM_KV.delete(stateKey);
      await sendTelegramMessage(env, chat.id, '首次使用请输入访问密码以绑定此 Telegram 账号：');
      return;
    }
    if (messageText && messageText === getAccessPassword(env)) {
      await env.TELEGRAM_KV.put(boundKey, '1');
      await env.TELEGRAM_KV.delete(stateKey);
      await sendTelegramMessage(env, chat.id, '验证成功，账号已绑定。以后无需再次输入密码。');
      shouldStart = true;
    } else {
      await sendTelegramMessage(env, chat.id, '请先发送 /start，然后输入访问密码完成绑定。');
      return;
    }
  }

  if (shouldStart) {
    state = { step: 'model' };
    await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
    const rows = [];
    for (let i = 0; i < TELEGRAM_MODELS.length; i += 2) {
      rows.push(TELEGRAM_MODELS.slice(i, i + 2).map(model => ({
        text: model.id === 'flux-1-schnell' ? `默认：${model.name}` : model.name,
        data: `model:${model.id}`
      })));
    }
    await sendTelegramMessage(env, chat.id, '请选择图片生成模型：', telegramButtons(rows));
    return;
  }

  if (callback) {
    const data = callback.data || '';
    const callbackMessage = callback.message;
    if (data.startsWith('model:')) {
      if (!state || state.step !== 'model') return;
      const model = TELEGRAM_MODELS.find(item => item.id === data.slice(6));
      if (!model) return;
      state = { step: 'quantity', model: model.id };
      await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
      await editTelegramMessage(env, chat.id, callbackMessage.message_id, `已选择：${model.name}`);
      await sendTelegramMessage(env, chat.id, '请选择生成数量：', telegramButtons([
        [1, 2, 3, 4].map(count => ({ text: `${count} 张`, data: `count:${count}` })),
        [6, 8].map(count => ({ text: `${count} 张`, data: `count:${count}` }))
      ]));
      return;
    }

    if (data.startsWith('count:') && state && state.step === 'quantity') {
      const count = Number(data.slice(6));
      if (!Number.isInteger(count) || count < 1 || count > 8) return;
      state = { ...state, step: 'prompt', num_outputs: count };
      await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
      await editTelegramMessage(env, chat.id, callbackMessage.message_id, `已选择生成 ${count} 张`);
      await sendTelegramMessage(env, chat.id, '请输入正向提示词：');
      return;
    }

    if (data === 'advanced:no' && state && state.step === 'advanced') {
      await env.TELEGRAM_KV.delete(stateKey);
      await editTelegramMessage(env, chat.id, callbackMessage.message_id, '未开启高级选项');
      await runTelegramGeneration(env, chat.id, state.model, state);
      return;
    }

    if (data === 'advanced:yes' && state && state.step === 'advanced') {
      if (state.model === 'flux-1-schnell') {
        state = { ...state, step: 'steps' };
        await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
        await editTelegramMessage(env, chat.id, callbackMessage.message_id, '已开启高级选项');
        await sendTelegramMessage(env, chat.id, '请选择生成步数（FLUX.1 [schnell]）：', telegramButtons([
          [4, 6, 8].map(steps => ({ text: String(steps), data: `steps:${steps}` }))
        ]));
      } else {
        state = { ...state, step: 'size' };
        await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
        await editTelegramMessage(env, chat.id, callbackMessage.message_id, '已开启高级选项');
        await sendTelegramMessage(env, chat.id, '请选择图片尺寸（正方形）：', telegramButtons([
          [512, 768, 1024].map(size => ({ text: `${size}×${size}`, data: `size:${size}` }))
        ]));
      }
      return;
    }

    if (data.startsWith('size:') && state && state.step === 'size') {
      const size = Number(data.slice(5));
      if (![512, 768, 1024].includes(size)) return;
      state = { ...state, step: 'steps', width: size, height: size };
      await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
      await editTelegramMessage(env, chat.id, callbackMessage.message_id, `图片尺寸：${size}×${size}`);
      await sendTelegramMessage(env, chat.id, '请选择生成步数：', telegramButtons([
        [10, 20, 30].map(steps => ({ text: String(steps), data: `steps:${steps}` }))
      ]));
      return;
    }

    if (data.startsWith('steps:') && state && state.step === 'steps') {
      const steps = Number(data.slice(6));
      const validSteps = state.model === 'flux-1-schnell' ? [4, 6, 8] : [10, 20, 30];
      if (!validSteps.includes(steps)) return;
      state = { ...state, num_steps: steps };
      await env.TELEGRAM_KV.delete(stateKey);
      await editTelegramMessage(env, chat.id, callbackMessage.message_id, `生成步数：${steps}`);
      await runTelegramGeneration(env, chat.id, state.model, state);
    }
    return;
  }

  if (!messageText || !state) {
    await sendTelegramMessage(env, chat.id, '发送 /start 开始生成，或发送 /cancel 取消当前操作。');
    return;
  }

  if (state.step === 'prompt') {
    state = { ...state, step: 'negative_prompt', prompt: messageText };
    await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
    await sendTelegramMessage(env, chat.id, '请输入反向提示词；没有的话发送 - ：');
  } else if (state.step === 'negative_prompt') {
    state = {
      ...state,
      step: 'advanced',
      negative_prompt: messageText === '-' ? '' : messageText
    };
    await env.TELEGRAM_KV.put(stateKey, JSON.stringify(state), { expirationTtl: 86400 });
    await sendTelegramMessage(env, chat.id, '是否开启高级选项？', telegramButtons([
      [{ text: '开启', data: 'advanced:yes' }, { text: '不开启', data: 'advanced:no' }]
    ]));
  } else {
    await sendTelegramMessage(env, chat.id, '请按当前步骤操作，或发送 /start 重新开始。');
  }
}


export default {
  async fetch(request, env) {
    const originalHost = request.headers.get("host");

    // CORS Headers
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: corsHeaders
      });
    }

    try {
      const url = new URL(request.url);
      const path = url.pathname;

      const directTelegramSetup = path === '/telegram' && request.method === 'GET';
      if ((path === '/api/telegram/setup' && request.method === 'POST') || directTelegramSetup) {
        const secret = env.TELEGRAM_WEBHOOK_SECRET;
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_USER_ID || !getAccessPassword(env) ||
            !env.TELEGRAM_KV || !env.AI || !secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
          return new Response(JSON.stringify({
            error: 'Telegram bot variables, ACCESS_PASSWORD, TELEGRAM_KV, AI binding, or valid webhook secret are not configured'
          }), {
            status: 503,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        if (!directTelegramSetup && request.headers.get('Authorization') !== `Bearer ${secret}`) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        const webhookUrl = `${url.origin}${directTelegramSetup ? '/telegram' : '/api/telegram/webhook'}`;
        const result = await telegramApi(env, 'setWebhook', {
          url: webhookUrl,
          secret_token: secret,
          allowed_updates: ['message', 'callback_query']
        });
        return new Response(JSON.stringify({
          success: true,
          message: 'Telegram webhook activated. Send /start to your bot.',
          webhook_url: webhookUrl,
          telegram: result
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      } else if ((path === '/api/telegram/webhook' || path === '/telegram') && request.method === 'POST') {
        if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_USER_ID || !getAccessPassword(env) ||
            !env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_KV || !env.AI) {
          return new Response(JSON.stringify({
            error: 'Telegram environment variables, ACCESS_PASSWORD, TELEGRAM_KV, and AI binding are required'
          }), {
            status: 503,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TELEGRAM_WEBHOOK_SECRET) {
          return new Response('Unauthorized', { status: 401 });
        }
        const update = await request.json();
        let updateKey;
        if (update && Number.isInteger(update.update_id)) {
          updateKey = `telegram:update:${update.update_id}`;
          if (await env.TELEGRAM_KV.get(updateKey)) return new Response('OK');
          await env.TELEGRAM_KV.put(updateKey, '1', { expirationTtl: 86400 });
        }
        try {
          await handleTelegramUpdate(env, update);
        } catch (error) {
          if (updateKey) await env.TELEGRAM_KV.delete(updateKey);
          throw error;
        }
        return new Response('OK');
      }

      // process api requests
      if (path === '/api/models') {
        // get available models list
        return new Response(JSON.stringify(AVAILABLE_MODELS), {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json'
          }
        });
      } else if (path === '/api/prompts') {
        // get random prompts list
        return new Response(JSON.stringify(RANDOM_PROMPTS), {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json'
          }
        });
      } else if (path === '/api/config') {
        const accessPassword = getAccessPassword(env);
        const passwordConfigured = Boolean(accessPassword);
        const authenticated = passwordConfigured && await isAuthCookieValid(request, accessPassword);
        return new Response(JSON.stringify({
          require_password: true,
          password_configured: passwordConfigured,
          auth_scheme: 'hmac-sha256-v1',
          authenticated: passwordConfigured && authenticated
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      } else if (path === '/api/auth' && request.method === 'POST') {
        // perform password authentication and set cookie
        const data = await request.json().catch(() => ({}));
        const accessPassword = getAccessPassword(env);
        if (!accessPassword) {
          return new Response(JSON.stringify({ error: 'ACCESS_PASSWORD is not configured' }), {
            status: 503,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        if (!data || typeof data.password !== 'string' || data.password !== accessPassword) {
          return new Response(JSON.stringify({ error: '密码错误' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        const authToken = await createAuthToken(accessPassword);
        const cookie = `auth=${authToken}; Path=/; Max-Age=${AUTH_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax; Secure`;
        return new Response(JSON.stringify({ success: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Set-Cookie': cookie }
        });
      } else if (request.method === 'POST') {
        // process POST request for image generation
        const data = await request.json();
        const accessPassword = getAccessPassword(env);
        if (!accessPassword) {
          return new Response(JSON.stringify({ error: 'ACCESS_PASSWORD is not configured' }), {
            status: 503,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        
        // Check if password is required and valid (Cookie or request body)
        const authedByCookie = await isAuthCookieValid(request, accessPassword);
        const authedByBody = data && typeof data.password === 'string' && data.password === accessPassword;
        if (!(authedByCookie || authedByBody)) {
          return new Response(JSON.stringify({ error: '需要正确的访问密码' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        
        if ('prompt' in data && 'model' in data) {
          const selectedModel = AVAILABLE_MODELS.find(m => m.id === data.model);
          if (!selectedModel) {
            return new Response(JSON.stringify({ error: 'Model is invalid' }), { 
              status: 400,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
          }
          
          const model = selectedModel.key;
          let inputs = {};
          const fetchImageToBytes = async (url, label) => {
            const resp = await fetch(url);
            if (!resp.ok) {
              return { error: `${label}获取失败，HTTP ${resp.status}` };
            }
            const ct = resp.headers.get('content-type') || '';
            if (!ct.startsWith('image/')) {
              return { error: `${label}不是图片资源，content-type=${ct}` };
            }
            const cl = parseInt(resp.headers.get('content-length') || '0', 10);
            // 设定 10MB 上限，避免大文件触发内部错误
            if (cl && cl > 10 * 1024 * 1024) {
              return { error: `${label}体积过大(${(cl/1024/1024).toFixed(2)}MB)，请不超过10MB` };
            }
            const bytes = new Uint8Array(await resp.arrayBuffer());
            return { bytes, contentType: ct, size: bytes.length };
          };
          const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
          const sanitizeDimension = (val, def = 512) => {
            let v = typeof val === 'number' ? val : def;
            v = clamp(v, 256, 2048);
            // 四舍五入到最近的64倍数
            v = Math.round(v / 64) * 64;
            return v;
          };
          
          // Input parameter processing
          if (data.model === 'flux-1-schnell') {
            let steps = data.num_steps || 6;
            if (steps >= 8) steps = 8;
            else if (steps <= 4) steps = 4;
            
            // Only prompt and steps
            inputs = {
              prompt: data.prompt || 'cyberpunk cat',
              steps: steps
            };
          } else if (
            data.model === 'stable-diffusion-v1-5-img2img' ||
            data.model === 'stable-diffusion-v1-5-inpainting'
          ) {
            // 图生图 / 局部重绘需要图像URL
            if (!data.image_url) {
              return new Response(JSON.stringify({ error: '该模型需要提供 image_url 参数（输入图像 URL）' }), {
                status: 400,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
              });
            }

            // 拉取输入图像/遮罩为二进制并校验
            const imageResult = await fetchImageToBytes(data.image_url, '输入图像');
            if (imageResult.error) {
              return new Response(JSON.stringify({ error: imageResult.error }), {
                status: 400,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
              });
            }

            let maskBytes = undefined;
            if (data.model === 'stable-diffusion-v1-5-inpainting') {
              if (!data.mask_url) {
                return new Response(JSON.stringify({ error: '该模型需要提供 mask_url 参数（遮罩图像 URL）' }), {
                  status: 400,
                  headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
              const maskResult = await fetchImageToBytes(data.mask_url, '遮罩图像');
              if (maskResult.error) {
                return new Response(JSON.stringify({ error: maskResult.error }), {
                  status: 400,
                  headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
              maskBytes = maskResult.bytes;
            }

            // 兼容一些模型对字段命名的要求：有的需要 mask_image
            inputs = {
              prompt: data.prompt || 'cyberpunk cat',
              negative_prompt: data.negative_prompt || '',
              // 建议使用更小的分辨率，避免 3001 内部错误
              height: sanitizeDimension(parseInt(data.height, 10) || 512, 512),
              width: sanitizeDimension(parseInt(data.width, 10) || 512, 512),
              num_steps: clamp(parseInt(data.num_steps, 10) || 20, 1, 50),
              strength: clamp(parseFloat(data.strength ?? 0.8), 0.0, 1.0),
              guidance: clamp(parseFloat(data.guidance ?? 7.5), 0.0, 30.0),
              seed: data.seed || parseInt((Math.random() * 1024 * 1024).toString(), 10),
              image: [...imageResult.bytes],
              ...(maskBytes ? { mask: [...maskBytes], mask_image: [...maskBytes] } : {})
            };
          } else {
            // Default input parameters
            inputs = {
              prompt: data.prompt || 'cyberpunk cat',
              negative_prompt: data.negative_prompt || '',
              height: data.height || 1024,
              width: data.width || 1024,
              num_steps: data.num_steps || 20,
              strength: data.strength || 0.1,
              guidance: data.guidance || 7.5,
              seed: data.seed || parseInt((Math.random() * 1024 * 1024).toString(), 10),
            };
          }

          console.log(`Generating image with ${model} and prompt: ${inputs.prompt.substring(0, 50)}...`);
          
          try {
            const numOutputs = clamp(parseInt(data.num_outputs, 10) || 1, 1, 8);
            const generateOnce = async (seedOffset = 0) => {
              const localInputs = { ...inputs };
              if (typeof localInputs.seed === 'number') localInputs.seed = localInputs.seed + seedOffset;
              const t0 = Date.now();
              const res = await env.AI.run(model, localInputs);
              const t1 = Date.now();
              return { res, seconds: (t1 - t0) / 1000 };
            };

            // helper: convert bytes to base64
            const bytesToBase64 = (bytes) => {
              let binary = '';
              const chunk = 0x8000;
              for (let i = 0; i < bytes.length; i += chunk) {
                const sub = bytes.subarray(i, i + chunk);
                binary += String.fromCharCode.apply(null, sub);
              }
              return btoa(binary);
            };

            if (numOutputs > 1) {
              const tasks = Array.from({ length: numOutputs }, (_, i) => generateOnce(i));
              const results = await Promise.all(tasks);
              const secondsAvg = results.reduce((s, r) => s + r.seconds, 0) / results.length;

              const images = [];
              for (const { res } of results) {
                if (data.model === 'flux-1-schnell') {
                  const json = typeof res === 'object' ? res : JSON.parse(res);
                  if (!json.image) throw new Error('Invalid response from FLUX: missing image');
                  images.push(`data:image/png;base64,${json.image}`);
                } else {
                  // binary bytes -> base64
                  let bytes;
                  if (res instanceof Uint8Array) bytes = res;
                  else if (res && typeof res === 'object' && typeof res.byteLength === 'number') bytes = new Uint8Array(res);
                  else bytes = new Uint8Array(await new Response(res).arrayBuffer());
                  images.push(`data:image/png;base64,${bytesToBase64(bytes)}`);
                }
              }

              return new Response(JSON.stringify({ images }), {
                headers: {
                  ...corsHeaders,
                  'Content-Type': 'application/json',
                  'X-Used-Model': selectedModel.id,
                  'X-Server-Seconds': secondsAvg.toFixed(3),
                }
              });
            }

            const { res: response, seconds: serverSeconds } = await generateOnce(0);
  
            // Processing the response of the flux-1-schnell model
            if (data.model === 'flux-1-schnell') {
              let jsonResponse;
  
              if (typeof response === 'object') {
                jsonResponse = response;
              } else {
                try {
                  jsonResponse = JSON.parse(response);
                } catch (e) {
                  console.error('Failed to parse JSON response:', e);
                  return new Response(JSON.stringify({ 
                    error: 'Failed to parse response',
                    details: e.message
                  }), { 
                    status: 500,
                    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                  });
                }
              }
  
              if (!jsonResponse.image) {
                return new Response(JSON.stringify({ 
                  error: 'Invalid response format',
                  details: 'Image data not found in response'
                }), { 
                  status: 500,
                  headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
  
              try {
                // Convert from base64 to binary data
                const binaryString = atob(jsonResponse.image);
                const bytes = new Uint8Array(binaryString.length);
                for (let i = 0; i < binaryString.length; i++) {
                  bytes[i] = binaryString.charCodeAt(i);
                }
  
                // Returns binary data in PNG format
                return new Response(bytes, {
                  headers: {
                    ...corsHeaders,
                    'content-type': 'image/png',
                    'X-Used-Model': selectedModel.id,
                    ...(inputs.seed ? { 'X-Seed': String(inputs.seed) } : {}),
                    'X-Image-Bytes': String(bytes.length),
                    'X-Server-Seconds': serverSeconds.toFixed(3),
                  },
                });
              } catch (e) {
                console.error('Failed to convert base64 to binary:', e);
                return new Response(JSON.stringify({ 
                  error: 'Failed to process image data',
                  details: e.message
                }), { 
                  status: 500,
                  headers: { ...corsHeaders, 'Content-Type': 'application/json' }
                });
              }
            } else {
                // Return the response directly (binary)
                let imageByteSize = undefined;
                try {
                  if (response && typeof response === 'object') {
                    if (response instanceof Uint8Array) imageByteSize = response.length;
                    // ArrayBuffer has byteLength
                    if (typeof response.byteLength === 'number') imageByteSize = response.byteLength;
                  }
                } catch (_) {}

                return new Response(response, {
                  headers: {
                    ...corsHeaders,
                    'content-type': 'image/png',
                    'X-Used-Model': selectedModel.id,
                    ...(inputs.seed ? { 'X-Seed': String(inputs.seed) } : {}),
                    ...(imageByteSize ? { 'X-Image-Bytes': String(imageByteSize) } : {}),
                    'X-Server-Seconds': serverSeconds.toFixed(3),
                  },
                });
              }
            } catch (aiError) {
            console.error('AI generation error:', aiError);
            return new Response(JSON.stringify({ 
              error: 'Image generation failed',
              details: aiError && (aiError.message || aiError.toString()),
              model: selectedModel.id
            }), { 
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            });
          }
        } else {
          return new Response(JSON.stringify({ error: 'Missing required parameter: prompt or model' }), { 
            status: 400, 
            headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
          });
        }
      } else if (path.endsWith('.html') || path === '/') {
        // redirect to index.html for HTML requests
        return new Response(HTML.replace(/{{host}}/g, originalHost), {
          status: 200,
          headers: {
            ...corsHeaders,
            "content-type": "text/html"
          }
        });
      } else {
        return new Response('Not Found', { status: 404 });
      }
    } catch (error) {
      console.error('Worker error:', error);
      return new Response(JSON.stringify({ error: 'Internal server error', details: error.message }), { 
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
  },
};