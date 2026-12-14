'use strict';

const fs = require('node:fs');
const { noopLogger } = require('../util/logger');

const SCHEME = 'dbimg';

/** 在 app ready 之前调用，声明自定义协议权限 */
function registerImageScheme(protocol) {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: false,
      },
    },
  ]);
}

/** 渲染层使用的图片代理地址 */
function buildImageUrl(rawUrl) {
  return `${SCHEME}://img?url=${encodeURIComponent(String(rawUrl || ''))}`;
}

/**
 * 注册 dbimg:// 协议：带 Referer 代理抓取豆瓣海报并缓存，失败回退占位图
 * 必须在 app ready 之后调用
 */
function registerImageProtocol({ protocol, imageCache, noImagePath, logger = noopLogger }) {
  let placeholder = null;
  try {
    placeholder = fs.readFileSync(noImagePath);
  } catch {
    placeholder = Buffer.alloc(0);
  }

  protocol.handle(SCHEME, async (request) => {
    let target = '';
    try {
      const u = new URL(request.url);
      target = u.searchParams.get('url') || '';
    } catch {
      target = '';
    }
    if (!target) {
      return new Response(placeholder, {
        status: 200,
        headers: { 'content-type': 'image/png', 'cache-control': 'no-store' },
      });
    }
    try {
      const img = await imageCache.get(target);
      return new Response(img.buffer, {
        status: 200,
        headers: {
          'content-type': img.contentType || 'image/jpeg',
          'cache-control': 'public, max-age=86400',
        },
      });
    } catch (err) {
      logger.warn('image proxy failed, using placeholder', {
        host: (() => {
          try {
            return new URL(target).hostname;
          } catch {
            return '';
          }
        })(),
        code: err && err.code,
      });
      return new Response(placeholder, {
        status: 200,
        headers: { 'content-type': 'image/png', 'cache-control': 'no-store' },
      });
    }
  });
}

module.exports = { SCHEME, registerImageScheme, registerImageProtocol, buildImageUrl };
