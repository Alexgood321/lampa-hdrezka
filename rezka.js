/*!
 * HDREZKA plugin for Lampa
 * --------------------------------------------------------
 *  - Online-balanser source (button "HDREZKA" on the card)
 *  - Account login (login + password) via /ajax/login/
 *  - Configurable mirror domain (default: rezka.fi)
 *  - Settings panel: domain / login / password / login button / status
 *
 *  Tested against the public HDREZKA site engine (DLE-based).
 *  Author: generated for the user via Perplexity Computer.
 *  License: MIT
 */
(function () {
    'use strict';

    if (window.rezka_plugin_ready) return;
    window.rezka_plugin_ready = true;

    /* ====================================================
     *  Plugin manifest (shown in Lampa "Extensions" panel)
     * ==================================================== */
    var manifest = {
        type: 'video',
        version: '1.7.28',
        name: 'HDREZKA',
        description: 'Просмотр и коллекции избранного HDRezka',
        component: 'rezka_online'
    };

    /* ====================================================
     *  Storage keys / defaults
     * ==================================================== */
    var STORAGE = {
        domain:   'rezka_domain',
        login:    'rezka_login',
        password: 'rezka_password',
        cookie:   'rezka_cookie',     // dle_user_id=...; dle_password=...
        status:   'rezka_status',     // 'logged' | 'guest' | 'error:<msg>'
        proxy:    'rezka_proxy_url',  // legacy CORS proxy
        bridge:   'rezka_bridge_url', // own HTTPS bridge
        token:    'rezka_bridge_token', // access token, never shown in settings
        cardButton: 'rezka_show_card_button',
        sourceButton: 'rezka_show_source_button'
    };

    /* Безопасный вызов Lampa.Storage.add — в разных билдах Lampa
       сигнатура разная. Используем get(name, default) — это работает везде.
       Сразу и инициализируем по умолчаниям через set(…, default), если пусто. */
    function ensureDefaults() {
        var defaults = {};
        defaults[STORAGE.domain]   = 'https://rezka.fi';
        defaults[STORAGE.login]    = '';
        defaults[STORAGE.password] = '';
        defaults[STORAGE.cookie]   = '';
        defaults[STORAGE.status]   = 'guest';
        defaults[STORAGE.proxy]    = '';
        defaults[STORAGE.bridge]   = '';
        defaults[STORAGE.token]    = '';
        defaults[STORAGE.cardButton] = true;
        defaults[STORAGE.sourceButton] = true;
        // Миграция с 1.0.x: ранее сохранялись пароль и cookie чужого origin.
        if (!Lampa.Storage.get('rezka_migrated_110', false)) {
            Lampa.Storage.set(STORAGE.cookie, '');
            Lampa.Storage.set(STORAGE.password, '');
            Lampa.Storage.set(STORAGE.status, 'guest');
            Lampa.Storage.set('rezka_migrated_110', true);
        }
        // Existing installations may still contain passwords from older versions.
        // Never retain a password in persistent Lampa settings.
        Lampa.Storage.set(STORAGE.password, '');
        Object.keys(defaults).forEach(function (k) {
            try {
                var cur = Lampa.Storage.get(k, '__none__');
                if (cur === '__none__' || cur === null || cur === undefined) {
                    Lampa.Storage.set(k, defaults[k]);
                }
            } catch (err) {}
        });
    }

    /* ====================================================
     *  Helpers
     * ==================================================== */
    function getDomain() {
        var d = (Lampa.Storage.get(STORAGE.domain) || 'https://rezka.fi').trim();
        if (!/^https?:\/\//i.test(d)) d = 'https://' + d;
        return d.replace(/\/+$/, '');
    }

    function getCookie() {
        return (Lampa.Storage.get(STORAGE.cookie) || '').trim();
    }

    function isLoggedIn() {
        return Lampa.Storage.get(STORAGE.status) === 'logged';
    }

    function buildHeaders(extra) {
        // Forbidden and non-simple cross-origin headers cause WebKit preflight/failure.
        var headers = { 'Accept': 'text/html, text/plain, application/json, */*' };
        // Браузер сам отправляет cookies HDRezka; вручную заголовок Cookie запрещён.
        if (extra) for (var k in extra) headers[k] = extra[k];
        return headers;
    }

    function getBridge() {
        return String(Lampa.Storage.get(STORAGE.bridge) || '').trim().replace(/\/+$/, '');
    }
    function getBridgeToken() {
        return String(Lampa.Storage.get(STORAGE.token) || '').trim();
    }
    function bridgeURL(path) {
        return getBridge() + '/' + String(path).replace(/^\/+/, '');
    }
    function bridgeRequest(url, post, success, error) {
        var endpoint = getBridge();
        var token = getBridgeToken();
        if (!/^https:\/\/[^/]+/i.test(endpoint)) {
            error('Укажи HTTPS-адрес личного шлюза');
            return { abort: function () {} };
        }
        if (token.length < 32) {
            error('Не задан токен шлюза (не менее 32 символов)');
            return { abort: function () {} };
        }
        var xhr = new XMLHttpRequest();
        var sent = false;
        function fail(message) {
            if (!sent) { sent = true; error(message); }
        }
        try {
            xhr.open(post === false || post == null ? 'GET' : 'POST', url, true);
            xhr.timeout = 20000;
            xhr.setRequestHeader('X-Rezka-Bridge-Token', token);
            if (post !== false && post != null) {
                xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
            }
            xhr.onload = function () {
                if (sent) return;
                if (xhr.status < 200 || xhr.status >= 300) {
                    var message = 'Шлюз HTTP ' + xhr.status;
                    try {
                        var result = JSON.parse(xhr.responseText);
                        message = result.error || result.detail || message;
                    } catch (ignore) {}
                    fail(message); return;
                }
                sent = true;
                success(xhr.responseText || '');
            };
            xhr.onerror = function () { fail('Не удаётся подключиться к шлюзу: проверь HTTPS и CORS'); };
            xhr.ontimeout = function () { fail('Таймаут подключения к шлюзу'); };
            xhr.send(post === false || post == null ? null : post);
        } catch (ex) { fail(ex.message || 'Ошибка подключения'); }
        return { abort: function () { sent = true; xhr.abort(); } };
    }
    function proxify(url) {
        if (getBridge()) return bridgeURL('/v1/proxy?url=' + encodeURIComponent(url));
        var p = String(Lampa.Storage.get(STORAGE.proxy) || '').trim();
        if (!p) return url;
        if (p.slice(-1) !== '/') p += '/';
        return p + url;
    }

    /**
     * HDREZKA "trash list" decoder for video URL (#h<base64-with-trash> payload).
     * 1:1 with the canonical algorithm used in nb557/online_mod and HdRezkaApi.
     */
    function decodeTrash(data) {
        if (!data || typeof data !== 'string') return data;
        if (data.charAt(0) !== '#') return data;

        // Сервер вставляет base64-версии этих строк, предварённых //_//
        var trashList = ['$$!!@$$@^!@#$$@', '@@@@@!##!^^^', '####^!!##!@@', '^^^!@##!!##', '$$#!!@#!@##'];

        // Аналог браузерного btoa() для UTF-8 строк
        function enc(str) {
            return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g,
                function (m, p1) { return String.fromCharCode(parseInt(p1, 16)); }));
        }
        function dec(str) {
            return decodeURIComponent(atob(str).split('').map(function (c) {
                return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
            }).join(''));
        }
        function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

        var x = data.substring(2); // убираем ведущие два символа (обычно "#h")
        trashList.forEach(function (t) {
            var token = '//_//' + enc(t);
            // все вхождения, а не только первое
            x = x.split(token).join('');
        });
        try { return dec(x); } catch (e) {
            try { return atob(x); } catch (e2) { return ''; }
        }
    }

    /**
     * Parse the HDREZKA playlist string returned by /ajax/get_cdn_series/.
     * Format (after decode): [1080p Ultra]https://x/1080.mp4 or https://x/1080.mp4,[720p]...
     */
    function parsePlaylist(str) {
        if (!str) return [];
        var result = [];
        var parts = str.split(',');
        parts.forEach(function (part) {
            var m = part.match(/\[([^\]]+)\](.+)/);
            if (!m) return;
            var label = m[1].trim();
            var urls = m[2].split(' or ');
            // Alternatives after "or" are mirrors of the same resolution.
            var file = urls[urls.length - 1].trim();
            result.push({ label: label, file: file });
        });
        return result;
    }

    /**
     * Free HDRezka streams only. Ultra / Premium variants are not playable
     * without a subscription, even when they appear in an API playlist.
     * We prefer the highest numeric resolution rather than the last URL.
     * The original quality labels remain available to Lampa's player menu.
     */
    function rezkaChooseFreeQuality(items) {
        var qualities = {};
        var best = null;
        var highest = -1;
        (items || []).forEach(function (item) {
            var label = String(item && item.label || '').trim();
            var file = String(item && item.file || '').trim();
            if (!label || !/^https?:\/\//i.test(file)) return;

            // Do not accidentally expose paid 1080p Ultra or 4K streams.
            if (/ultra|premium|премиум|подписк|\b(?:vip|uhd|[248]k)\b/i.test(label)) return;
            var match = label.match(/(?:^|[^0-9])(\d{3,4})\s*p\b/i);
            var resolution = match ? Number(match[1]) : 0;
            if (resolution > 1080) return;

            qualities[label] = file;
            if (resolution > highest) {
                highest = resolution;
                best = file;
            }
        });
        return { file: best, quality: qualities };
    }

    /**
     * Network helper – wraps Lampa.Reguest / native fetch.
     */
    function request(opts, success, error) {
        if (getBridge()) return bridgeRequest(opts.url, opts.post || false, success, error);
        var network = new Lampa.Reguest();
        network.timeout(15000);
        network.silent(opts.url, function (resp) {
            success(resp);
        }, function (a, b) {
            error(a, b);
        }, opts.post || false, {
            dataType: opts.dataType || 'text',
            headers: buildHeaders(opts.headers)
        });
        return network;
    }

    /* ====================================================
     *  Auth: login to HDREZKA
     * ==================================================== */
    function authenticate(login, password, cb) {
        if (getBridge()) {
            var fields = 'login=' + encodeURIComponent(login) + '&password=' + encodeURIComponent(password);
            bridgeRequest(bridgeURL('/v1/login'), fields, function (response) {
                var result;
                try { result = JSON.parse(response); } catch (error) {
                    Lampa.Storage.set(STORAGE.status, 'error:invalid bridge response');
                    cb(false, 'Шлюз вернул некорректный JSON'); return;
                }
                if (!result.ok || !result.authenticated) {
                    Lampa.Storage.set(STORAGE.status, 'error:not authorized');
                    cb(false, result.error || 'Сессия не подтверждена'); return;
                }
                Lampa.Storage.set(STORAGE.status, 'logged');
                cb(true, 'Авторизация через личный шлюз подтверждена');
            }, function (message) {
                Lampa.Storage.set(STORAGE.status, 'error:' + message);
                cb(false, message);
            });
            return;
        }
        var proxy = String(Lampa.Storage.get(STORAGE.proxy) || '').trim();
        if (!/^https:\/\//i.test(getDomain()) || (proxy && !/^https:\/\//i.test(proxy))) {
            cb(false, 'Для авторизации нужен HTTPS у зеркала и прокси');
            return;
        }
        var endpoint = proxify(getDomain() + '/ajax/login/?t=' + Date.now());
        var post = 'login_name=' + encodeURIComponent(login) +
            '&login_password=' + encodeURIComponent(password) + '&login_not_save=0';
        // Передаём пароль только в POST, никогда не кладём в Lampa.Storage.
        var network = new Lampa.Reguest();
        var completed = false;
        function finish(ok, message) {
            if (completed) return;
            completed = true;
            Lampa.Storage.set(STORAGE.password, '');
            Lampa.Storage.set(STORAGE.status, ok ? 'logged' : 'error:' + message);
            cb(ok, message);
        }
        function verifySession() {
            rezkaFetchFavorites('/favorites/', function (error, html) {
                if (error) {
                    finish(false, 'Вход принят, но избранное недоступно: ' + error);
                    return;
                }
                var parsed = rezkaParseFavorites(html, 1);
                if (parsed.error) {
                    finish(false, 'Вход принят, но сессия не подтверждена: ' + parsed.error);
                    return;
                }
                finish(true, 'Сессия подтверждена, избранное доступно');
            });
        }
        try {
            network.timeout(15000);
            network.silent(endpoint, function (response) {
                var json = response;
                if (typeof json === 'string') {
                    try { json = JSON.parse(json); }
                    catch (error) {
                        finish(false, 'Ответ не JSON: зеркало или Cloudflare блокирует вход');
                        return;
                    }
                }
                if (!json || !(json.success || json.message ===
                    'Уже авторизован на сайте. Необходимо обновить страницу!')) {
                    finish(false, json && json.message || 'HDRezka отклонила запрос входа');
                    return;
                }
                verifySession();
            }, function (error) {
                var detail = error && (error.status || error.message) || '';
                finish(false, 'Сетевая ошибка/CORS' + (detail ? ' (' + detail + ')' : '') +
                    '. На iOS требуется доступное зеркало или доверенный HTTPS-сервер для запросов');
            }, post, {
                dataType: 'text',
                withCredentials: true,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            });
        } catch (error) {
            finish(false, error.message || 'Не удалось выполнить запрос');
        }
    }

    function logout() {
        Lampa.Storage.set(STORAGE.cookie, '');
        Lampa.Storage.set(STORAGE.password, '');
        Lampa.Storage.set(STORAGE.status, 'guest');
    }

    /* ====================================================
     *  Search on HDREZKA
     *  GET /engine/ajax/search.php?q=<title>
     * ==================================================== */
    function searchRezka(query, year, cb) {
        var url = proxify(getDomain() + '/engine/ajax/search.php?q=' + encodeURIComponent(query));
        request({ url: url }, function (html) {
            // <li><a href="..."><span class="enty">Title</span> (Original, 2023)<span class="rating">8.50</span></a></li>
            var div = document.createElement('div');
            div.innerHTML = html;
            var items = [];
            div.querySelectorAll('a').forEach(function (a) {
                var href = a.getAttribute('href');
                if (!href || href.indexOf('search') !== -1) return;
                // Основное название — из .enty (русский вариант)
                var entyEl = a.querySelector('.enty');
                var title = entyEl ? (entyEl.textContent || '').trim() : '';
                // Полный текст (содержит и оригинал, и год, и рейтинг)
                var fullText = (a.textContent || '').trim();
                if (!title) {
                    // без .enty — берём всю строку до «(слово, год)»
                    title = fullText.replace(/\s*\([^)]*\d{4}\)[\s\S]*$/, '').trim();
                }
                // Год — из любого вхождения (4 цифры 19xx/20xx)
                var ym = fullText.match(/\b(19|20)\d{2}\b/);
                items.push({
                    url: href,
                    title: title,
                    year: ym ? ym[0] : ''
                });
            });
            // если знаем год — предпочитаем точное совпадение
            if (year) {
                var exact = items.filter(function (i) { return i.year == String(year); });
                if (exact.length) items = exact;
            }
            cb(items);
        }, function () { cb([]); });
    }

    /* ====================================================
     *  Parse film page → translators / seasons / film_id
     * ==================================================== */
    function rezkaParseTranslators(html, defaultId, camrip, ads, director) {
        var voices = [];
        var seen = {};
        try {
            var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
            // Current HDRezka markup: #translators-list > li[data-translator_id].
            // Older mirrors used .b-translator__list. Handle both.
            var list = doc.getElementById('translators-list') ||
                doc.querySelector('.b-translator__list');
            var nodes = list ? list.querySelectorAll('[data-translator_id]') :
                doc.querySelectorAll('li.b-translator__item[data-translator_id]');
            for (var i = 0; i < nodes.length; i++) {
                var item = nodes[i];
                var id = String(item.getAttribute('data-translator_id') || '').trim();
                if (!/^\d+$/.test(id) || seen[id]) continue;
                var name = String(item.getAttribute('title') ||
                    item.textContent || '').replace(/\s+/g, ' ').trim();
                if (!name) continue;
                seen[id] = true;
                // HDRezka itself marks subscription-only dubbing options with
                // b-prem_translator; do not infer paid access from studio names.
                var classes = String(item.getAttribute('class') || '');
                var premium = /(?:^|\s)b-prem_translator(?:\s|$)/.test(classes);
                voices.push({
                    id: id,
                    name: name,
                    premium: premium,
                    is_camrip: item.getAttribute('data-camrip') || camrip || '0',
                    is_ads: item.getAttribute('data-ads') || ads || '0',
                    is_director: item.getAttribute('data-director') || director || '0'
                });
            }
        } catch (error) {
            console.log('REZKA', 'translator list parsing error', error && error.message);
        }
        return voices;
    }

    function fetchFilmPage(filmUrl, cb, err) {
        request({ url: proxify(rezkaSiteURL(filmUrl) || filmUrl), dataType: 'text' }, function (str) {
            var info = {
                film_id: '',
                is_series: false,
                favs: '',
                voice: [],   // [{name, id, is_camrip, is_ads, is_director}]
                season: [],  // [{name, id}]
                episode: [], // [{name, season_id, episode_id}]
                page_url: filmUrl
            };

            // film id
            // The mirror may return camera/advertising flags larger than 1.
            // Previous [01] restriction rejected valid player markup as unparseable.
            var idm = str.match(/initCDN(?:Series|Movies)Events\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+))?/);
            if (!idm) {
                // Compatible with other mirrors that expose only ID and translator ID.
                idm = str.match(/initCDN(?:Series|Movies)Events\s*\(\s*(\d+)\s*,\s*(\d+)/);
            }
            if (idm) {
                // One actual provider identity and player type per page. Do
                // not accept a mismatched numeric URL or competing initializer.
                var inits=[],scan=/initCDN(Series|Movies)Events\s*\(\s*(\d+)\s*,/g,match;
                while((match=scan.exec(str))!==null){var value=match[1]+':'+match[2];if(inits.indexOf(value)<0)inits.push(value);}
                var urlId=null;try{var path=new URL(rezkaSiteURL(filmUrl)||filmUrl).pathname;var pm=path.match(/\/(\d{1,12})(?:-[^/]+)?\.html\/?$/);urlId=pm&&pm[1];}catch(ignore){}
                if(inits.length!==1||urlId&&urlId!==idm[1]){if(err)err('HDRezka: конфликт идентификатора страницы');return;}
                info.film_id = idm[1];
                var defVoiceId = idm[2];
                info.is_series = inits[0].indexOf('Series:')===0;
                var camrip = idm[3], ads = idm[4], director = idm[5] || '0';

                // favs hash
                var fm = str.match(/var\s+sof\s*=.*?\.send\([^,]+,\s*'([^']+)'/);
                if (!fm) fm = str.match(/data-favs="([^"]+)"/);
                if (fm) info.favs = fm[1];

                // HDRezka currently renders voices in #translators-list.
                info.voice = rezkaParseTranslators(str, defVoiceId, camrip, ads, director);
                info.default_voice_id = String(defVoiceId);
                if (!info.voice.length) {
                    var defName = '';
                    var dn = str.match(/<h2>В переводе<\/h2>:[\s\S]*?<td[^>]*>(.*?)<\/td>/);
                    if (dn) {
                        var dd = document.createElement('div'); dd.innerHTML = dn[1];
                        defName = (dd.textContent || '').trim();
                    }
                    info.voice.push({
                        name: defName || 'Перевод по умолчанию',
                        id: defVoiceId,
                        premium: false,
                        is_camrip: camrip, is_ads: ads, is_director: director
                    });
                }

                if (info.is_series) {
                    var sm = str.match(/<ul\b[^>]*class=["'][^"']*\bb-simple_seasons__list\b[^"']*["'][^>]*>[\s\S]*?<\/ul>/i);
                    if (sm) {
                        var ds = document.createElement('div'); ds.innerHTML = sm[0];
                        ds.querySelectorAll('.b-simple_season__item').forEach(function (li) {
                            info.season.push({
                                name: (li.textContent || '').trim(),
                                id: li.getAttribute('data-tab_id')
                            });
                        });
                    }
                    var em = str.match(/<ul\b[^>]*class=["'][^"']*\bb-simple_episodes__list\b[^"']*["'][^>]*>[\s\S]*?<\/ul>/gi);
                    if (em) {
                        em.forEach(function (block) {
                            var de = document.createElement('div'); de.innerHTML = block;
                            de.querySelectorAll('.b-simple_episode__item').forEach(function (li) {
                                info.episode.push({
                                    name: (li.textContent || '').trim(),
                                    season_id: li.getAttribute('data-season_id'),
                                    episode_id: li.getAttribute('data-episode_id')
                                });
                            });
                        });
                    }
                }
                cb(info);
            } else {
                if (/<title[^>]*>\s*(?:Вход|Login)/i.test(str) || /id=["']loginForm["']/.test(str)) {
                    err && err('HDRezka вернула страницу входа вместо плеера. Проверь сессию.');
                } else if (/just a moment|cf-challenge|checking your browser/i.test(str)) {
                    err && err('HDRezka заблокировала загрузку плеера проверкой браузера.');
                } else {
                    err && err('Не удалось определить ID плеера на странице HDRezka.');
                }
            }
        }, function (error) {
            err && err(typeof error === 'string' ? error : 'Сетевая ошибка при загрузке страницы');
        });
    }

    /* ====================================================
     *  Get direct stream url
     *  POST /ajax/get_cdn_series/  (action=get_movie | get_stream)
     * ==================================================== */
    function getStream(info, voice, season, episode, cb, err) {
        var url = proxify(getDomain() + '/ajax/get_cdn_series/?t=' + Date.now());
        var post;
        if (info.is_series && season && episode) {
            post = 'id=' + encodeURIComponent(info.film_id) +
                   '&translator_id=' + encodeURIComponent(voice.id) +
                   '&season=' + encodeURIComponent(season.id) +
                   '&episode=' + encodeURIComponent(episode.episode_id) +
                   '&favs=' + encodeURIComponent(info.favs || '') +
                   '&action=get_stream';
        } else {
            post = 'id=' + encodeURIComponent(info.film_id) +
                   '&translator_id=' + encodeURIComponent(voice.id) +
                   '&is_camrip=' + encodeURIComponent(voice.is_camrip || 0) +
                   '&is_ads=' + encodeURIComponent(voice.is_ads || 0) +
                   '&is_director=' + encodeURIComponent(voice.is_director || 0) +
                   '&favs=' + encodeURIComponent(info.favs || '') +
                   '&action=get_movie';
        }

        try {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', url, true);
            xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
            if (getBridge()) xhr.setRequestHeader('X-Rezka-Bridge-Token', getBridgeToken());
            else xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
            xhr.withCredentials = !getBridge();
            xhr.timeout = 15000;
            xhr.onload = function () {
                try {
                    var json = JSON.parse(xhr.responseText);
                    if (!json.success) { err && err(json.message || 'Сервер вернул ошибку'); return; }
                    var decoded = decodeTrash(json.url);
                    var items = parsePlaylist(decoded);
                    if (!items.length) { err && err('Пустой плейлист'); return; }
                    var selected = rezkaChooseFreeQuality(items);
                    if (!selected.file) {
                        err && err('Нет доступного бесплатного качества HDRezka (Ultra/Premium недоступны)');
                        return;
                    }
                    cb({
                        title: '',
                        file: selected.file,
                        quality: selected.quality,
                        subtitles: parseSubtitles(json.subtitle)
                    });
                } catch (e) { err && err('Не удалось разобрать ответ'); }
            };
            xhr.onerror = function () { err && err('Сетевая ошибка'); };
            xhr.ontimeout = function () { err && err('Таймаут'); };
            xhr.send(post);
        } catch (e) { err && err(e.message); }
    }

    function parseSubtitles(s) {
        if (!s || typeof s !== 'string') return [];
        // format: "[lang]url,[lang2]url2,..."
        return s.split(',').map(function (part) {
            var m = part.match(/\[([^\]]+)\](.+)/);
            return m ? { label: m[1], url: m[2] } : null;
        }).filter(Boolean);
    }

    /* ====================================================
     * Cross-device playback progress (own Netlify, separate from HDRezka).
     * External players only report launch, not watched/time position.
     * ==================================================== */
    var rezkaWatchActive = null;
    function rezkaWatchRequest(method, data, success, error) {
        if (!getBridge() || !getBridgeToken()) {
            if (error) error('Для синхронизации нужен личный HTTPS-шлюз');
            return { abort: function () {} };
        }
        var xhr = new XMLHttpRequest();
        var done = false;
        try {
            xhr.open(method, bridgeURL('/v1/watch/progress'), true);
            xhr.timeout = 15000;
            xhr.setRequestHeader('X-Rezka-Bridge-Token', getBridgeToken());
            if (method === 'POST') xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.onload = function () {
                if (done) return;
                done = true;
                if (xhr.status < 200 || xhr.status >= 300) {
                    if (error) error('HTTP ' + xhr.status);
                    return;
                }
                try {
                    if (success) success(JSON.parse(xhr.responseText));
                } catch (e) {
                    if (error) error('Некорректный ответ хранилища');
                }
            };
            xhr.onerror = function () { if (!done && error) error('Нет связи с синхронизацией'); };
            xhr.ontimeout = function () { if (!done && error) error('Таймаут синхронизации'); };
            xhr.send(method === 'POST' ? JSON.stringify(data) : null);
        } catch (e) { if (error) error(e.message || 'Ошибка синхронизации'); }
        return { abort: function () { done = true; xhr.abort(); } };
    }
    function rezkaWatchRead(done, error) {
        return rezkaWatchRequest('GET', null, function (data) {
            done(data && Array.isArray(data.items) ? data.items : []);
        }, error);
    }
    function rezkaWatchSave(item) {
        if (!item || item.cloudOwned || item.cloudReserved || !getBridge()) return;
        var payload={url:item.url,title:item.title,poster:item.poster,season:item.season,
            episode:item.episode,translator:item.translator,voice:item.voice,
            position:item.position,duration:item.duration,status:item.status};
        rezkaWatchRequest('POST', payload, function () {
            // New episodes should appear on the home shelf immediately.
            rezkaShelfCache = {};
        }, function (message) {
            console.log('REZKA', 'Watch save:', message);
        });
    }

    // Optional, read-only diagnostics. Resolve the coordinator at launch, not
    // bootstrap, so missing/older/reloaded Sync Pro cannot break playback.
    // Full TMDB detail responses omit media_type; the full activity has
    // method/id/source. Use only consistent, explicitly TMDB-sourced evidence.
    // This identifies the requested card, not the selected provider title.
    function rezkaShadowMediaKey(movie, context, isSeries) {
        movie = movie || {};
        context = context || {};
        function kind(value) {
            var v = String(value || '').toLowerCase();
            return v === 'series' ? 'tv' : v;
        }
        function tmdb(source) {
            return /^(tmdb|themoviedb)$/.test(String(source || '').toLowerCase());
        }
        var cardId = String(movie.id == null ? '' : movie.id);
        var explicit = String(movie.tmdb_id == null ? '' : movie.tmdb_id);
        var contextId = String(context.id == null ? '' : context.id);
        var source = String(movie.source || '').toLowerCase();
        var contextSource = String(context.source || '').toLowerCase();
        var id = explicit || cardId;
        if (!/^[1-9]\d{0,11}$/.test(id)) return '';
        if (explicit && cardId && explicit !== cardId) return '';
        var bound = contextId === id && tmdb(contextSource);
        if (source ? !tmdb(source) : !bound) return '';
        if (contextId && contextId !== id) return '';
        if (contextSource && !tmdb(contextSource)) return '';
        var types = [];
        var fields = [kind(movie.media_type), kind(movie.type)];
        if (bound || (contextId === id && tmdb(source))) fields.push(kind(context.method));
        fields.forEach(function (k) {
            if (k === 'tv' || k === 'movie') types.push(k);
        });
        // TMDB detail responses carry first_air_date/number_of_seasons for TV,
        // release_date for movies. Do not infer type from a bare title or ID.
        if (movie.first_air_date || typeof movie.number_of_seasons === 'number' ||
            Array.isArray(movie.seasons)) types.push('tv');
        if (movie.release_date) types.push('movie');
        var expected = isSeries ? 'tv' : 'movie';
        if (!types.length || types.some(function(k){return k !== expected;})) return '';
        return 'tmdb:' + expected + ':' + id;
    }

    // Shared presentation v1. The authoritative status is supplied by Sync Pro;
    // a local provider observation is only a fallback, never a cloud write.
    function episodeUiV1(view){
        var v=view||{},status=['done','inferred','started','none','unknown'].indexOf(v.status)>=0?v.status:'unknown';
        var colors={done:['#244d38','#40b97d','#78e5a8'],inferred:['#2b4335','#40b97d','#78e5a8'],started:['#57442c','#d9a143','#e7b457'],none:['','',''],unknown:['','','']};
        var c=colors[status],complete=status==='done'||status==='inferred';
        function time(n){n=Math.floor(n);var h=Math.floor(n/3600),m=Math.floor(n/60)%60,s=n%60;return (h?h+':'+('0'+m).slice(-2):m)+':'+('0'+s).slice(-2);}
        var p=typeof v.percent==='number'&&isFinite(v.percent)?Math.max(0,Math.min(100,v.percent)):null;
        var label=status==='done'?'Просмотрено':status==='inferred'?'Предположительно просмотрено':status==='started'?'Просмотр начат':status==='none'?'Не просмотрено':'Нет данных просмотра';
        if(status==='started'&&typeof v.position_seconds==='number'&&v.position_seconds>=0&&typeof v.duration_seconds==='number'&&v.duration_seconds>0)
            label=time(v.position_seconds)+' / '+time(v.duration_seconds)+(p!==null?' · '+Math.round(p)+'%':'');
        else if(status==='started')label+=' · без таймкода';
        if(v.local===true)label+=' · локально';
        if(v.pending===true)label+=' · ожидает синхронизации';
        return {status:status,complete:complete,label:label,percent:status==='started'?p:null,
            rowStyle:c[0]?'background-color:'+c[0]+';border-left:3px solid '+c[1]+';box-shadow:inset 0 0 0 1px '+c[1]+';':'',
            color:c[2]||'rgba(255,255,255,.62)',icon:complete?'<path d="M4 12.5l5.1 5.1L20 6.7"/>':status==='started'?'<path d="M9 5l10 7-10 7z"/>':'<circle cx="12" cy="12" r="8"/>',
            action:complete?'Снять отметку просмотра':'Отметить просмотренной'};
    }
    function episodeUiButtonV1(row,view,invoke){
        var ui=episodeUiV1(view);
        row.attr('data-lsp-episode-state',ui.status).attr('style',ui.rowStyle);
        var status=$('<div class="lsp-online-status-v1" style="display:flex;align-items:center;gap:.45em;font-size:.85em;min-width:0"></div>');
        var badge=$('<span role="button" class="lsp-online-mark-v1" tabindex="0" style="display:inline-flex;align-items:center;justify-content:center;flex:0 0 2em;height:2em;border-radius:50%;border:1px solid currentColor;cursor:pointer"><svg viewBox="0 0 24 24" style="width:1.15em;height:1.15em;fill:none;stroke:currentColor;stroke-width:2.3;pointer-events:none">'+ui.icon+'</svg></span>');
        badge.attr('aria-label',ui.action).attr('title',ui.action);
        var last=-Infinity;
        function action(e){
            if(e){if(e.preventDefault)e.preventDefault();if(e.stopImmediatePropagation)e.stopImmediatePropagation();if(e.stopPropagation)e.stopPropagation();}
            var now=Date.now();if(now-last<250)return;last=now;if(invoke)invoke();
        }
        badge.on('hover:enter',action);badge.on('keydown',function(e){if(e&&(e.key==='Enter'||e.key===' '))action(e);});
        if(badge[0]&&badge[0].addEventListener)badge[0].addEventListener('click',action,true);else badge.on('click',action);
        status.attr('style','display:flex;align-items:center;gap:.45em;font-size:.85em;color:'+ui.color);
        status.append(badge);status.append($('<span></span>').text(ui.label));row.append(status);
        if(ui.percent!==null){var bar=$('<div style="height:4px;background:rgba(255,255,255,.16);margin-top:.4em;border-radius:4px"></div>');bar.append($('<div></div>').attr('style','height:4px;background:#40b97d;border-radius:4px;width:'+ui.percent+'%'));row.append(bar);}
        return ui;
    }
    function rezkaEpisodeNumber(label,kind){
        var m=String(label||'').trim().match(kind==='season'?/^(?:сезон\s+(\d{1,3})|(\d{1,3})\s+сезон)$/i:/^(?:серия\s+(\d{1,4})|(\d{1,4})\s+серия)$/i);
        if(!m)return null;var n=Number(m[1]||m[2]);return kind==='episode'&&n<1?null:n;
    }
    function rezkaEpisodeKey(info,season,ep){
        if(!info.is_series)return 'movie';
        var sn=rezkaEpisodeNumber(season&&season.name,'season'),en=rezkaEpisodeNumber(ep&&ep.name,'episode');
        if(sn===null||en===null||!season||!ep||String(ep.season_id)!==String(season.id))return '';
        if(info.season.filter(function(x){return rezkaEpisodeNumber(x.name,'season')===sn;}).length!==1||
          info.episode.filter(function(x){return String(x.season_id)===String(season.id)&&rezkaEpisodeNumber(x.name,'episode')===en;}).length!==1)return '';
        return 's'+sn+':e'+en;
    }
    function rezkaExactResumePosition(movie,info,voice,season,ep){
        var p=Number(movie&&movie.rezka_resume_position),v=String(movie&&movie.rezka_resume_translator||'');
        if(!Number.isFinite(p)||p<0||p>86400||!v||v!==String(voice&&voice.id||''))return 0;
        // A provider checkpoint belongs to a film as well as an episode.
        if(!movie||!movie.rezka_resume_film_id||String(movie.rezka_resume_film_id)!==String(info.film_id))return 0;
        if(info.is_series&&(String(movie.rezka_resume_season||'')!==String(season&&season.id||'')||
           String(movie.rezka_resume_episode||'')!==String(ep&&ep.episode_id||'')))return 0;
        return Math.floor(p);
    }
    function rezkaShadowPrepare(info, movie, voice, season, episode, play, context) {
        try {
            var sync = window.LampaSyncPro;
            var api = sync && sync.hdrezkaShadow;
            if (!api || api.version !== 1 || typeof api.prepare !== 'function') return;
            function id(value) { return value == null ? '' : String(value); }
            function numberLabel(value, kind) {
                var label = String(value || '').trim();
                var match = kind === 'season' ?
                    label.match(/^(?:сезон\s+(\d{1,3})|(\d{1,3})\s+сезон)$/i) :
                    label.match(/^(?:серия\s+(\d{1,4})|(\d{1,4})\s+серия)$/i);
                if (!match) return '';
                var n = Number(match[1] || match[2]);
                return kind === 'episode' && n < 1 ? '' : String(n);
            }
            var media = rezkaShadowMediaKey(movie, context, info.is_series);
            var sn = numberLabel(season && season.name, 'season');
            var en = numberLabel(episode && episode.name, 'episode');
            var ep = info.is_series ? (sn !== '' && en !== '' ? 's'+sn+':e'+en : '') : 'movie';
            var marker = api.prepare({
                schema: 1, media_key: media, episode_key: ep,
                source_recipe: {film_id: id(info.film_id),
                    season_id: info.is_series ? id(season && season.id) : '0',
                    episode_id: info.is_series ? id(episode && episode.episode_id) : '0',
                    translator_id: id(voice && voice.id),
                    voice_label: String(voice && voice.name || '').trim()}
            });
            if (typeof marker === 'string' && marker)
                play.__lsp_hdrezka_shadow_v1 = marker;
        } catch (ignore) { /* Diagnostics must never interrupt playback. */ }
    }

    function rezkaWatchLaunch(info, movie, voice, season, episode, stream, marker) {
        if (!getBridge()) return;
        var title = String(movie && (movie.title || movie.name) || '').trim();
        if (!title) return;
        var url = rezkaSiteURL(info.page_url);
        if (!url) return;
        var reserved=false;
        try {
            var api=window.LampaSyncPro&&window.LampaSyncPro.hdrezkaShadow;
            reserved=!!(marker&&api&&api.version===1&&typeof api.reserveNative==='function'&&api.reserveNative(marker));
        }catch(ignore){}
        rezkaWatchActive = {
            cloudMarker:marker||'',cloudReserved:reserved,cloudOwned:false,
            url: url, title: title,
            poster: movie.rezka_poster || '',
            season: season ? String(season.id) : '',
            episode: episode ? String(episode.episode_id) : '',
            translator: voice ? String(voice.id) : '',
            voice: voice ? String(voice.name) : '',
            position: 0, duration: 0, status: 'started',
            stream: stream, startedAt: Date.now(),
            lastSent: 0, resume: Number(movie.rezka_resume_position) || 0,
            finished: false
        };
        rezkaWatchSave(rezkaWatchActive);
    }
    function rezkaWatchResolveOwner(current,data,native) {
        if(!current.cloudReserved)return;
        var owner=false;
        try{
            var api=window.LampaSyncPro&&window.LampaSyncPro.hdrezkaShadow;
            owner=!!(native&&data&&data.__lsp_hdrezka_shadow_v1===current.cloudMarker&&api&&
                api.version===1&&typeof api.claimNative==='function'&&api.claimNative(current.cloudMarker));
        }catch(ignore){}
        current.cloudReserved=false;current.cloudOwned=owner;
        if(!owner)rezkaWatchSave(current);
    }
    function rezkaWatchInstall() {
        if (!Lampa.Player || !Lampa.Player.listener || !Lampa.Player.listener.follow) return;
        Lampa.Player.listener.follow('external',function(data){
            data=data&&data.data||data;
            var current=rezkaWatchActive;
            if(!current||!current.cloudReserved||!data||data.__lsp_hdrezka_shadow_v1!==current.cloudMarker)return;
            rezkaWatchResolveOwner(current,data,false);
        });
        Lampa.Player.listener.follow('start', function (data) {
            data=data&&data.data||data;
            var current = rezkaWatchActive;
            if (!current || Date.now() - current.startedAt > 120000) return;
            var markerMatches=!!(current.cloudMarker&&data&&data.__lsp_hdrezka_shadow_v1===current.cloudMarker);
            if(data&&data.__lsp_hdrezka_shadow_v1&&current.cloudMarker&&!markerMatches)return;
            if(!markerMatches&&data&&data.url&&current.stream&&data.url!==current.stream)return;
            if(current.cloudReserved){
                if(!data||data.__lsp_hdrezka_shadow_v1!==current.cloudMarker)return;
                rezkaWatchResolveOwner(current,data,true);
            }
            if (!Lampa.PlayerVideo || !Lampa.PlayerVideo.listener ||
                !Lampa.PlayerVideo.listener.follow) return;
            var events = Lampa.PlayerVideo.listener;
            var closed = false;
            var seeked = false;
            function updateTime(e) {
                if (closed || !e) return;
                var seconds = Number(e.current);
                var duration = Number(e.duration);
                if (isFinite(seconds) && seconds >= 0 && seconds < 86400)
                    current.position = Math.round(seconds);
                if (isFinite(duration) && duration > 0 && duration < 86400)
                    current.duration = Math.round(duration);
                if (current.duration && current.position >= current.duration * 0.9)
                    current.status = 'completed';
                else current.status = 'progress';
                if (Date.now() - current.lastSent >= 20000) {
                    current.lastSent = Date.now();
                    rezkaWatchSave(current);
                }
            }
            function pause() {
                if (!closed && !current.finished) rezkaWatchSave(current);
            }
            function ended() {
                if (closed) return;
                current.status = 'completed';
                current.finished = true;
                if (current.duration) current.position = current.duration;
                rezkaWatchSave(current);
            }
            function attemptSeek() {
                if (closed || seeked || current.resume < 10) return;
                try {
                    var video = Lampa.PlayerVideo.video;
                    if (video && video.jquery) video = video[0];
                    if (video && typeof video.currentTime === 'number' &&
                        (!video.duration || current.resume < video.duration - 5)) {
                        video.currentTime = current.resume;
                        seeked = true;
                    }
                } catch (ignore) {}
            }
            function stop() {
                if (closed) return;
                closed = true;
                if (!current.finished) rezkaWatchSave(current);
                if (events.remove) {
                    events.remove('timeupdate', updateTime);
                    events.remove('pause', pause);
                    events.remove('ended', ended);
                    events.remove('canplay', attemptSeek);
                }
                if (Lampa.Player.listener.remove) Lampa.Player.listener.remove('destroy', stop);
                if (rezkaWatchActive === current) rezkaWatchActive = null;
            }
            events.follow('timeupdate', updateTime);
            events.follow('pause', pause);
            events.follow('ended', ended);
            events.follow('canplay', attemptSeek);
            Lampa.Player.listener.follow('destroy', stop);
        });
    }

    /* ====================================================
     *  Lampa Online component
     * ==================================================== */
    function component(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var files = new Lampa.Explorer(object);
        var filter = new Lampa.Filter(object);
        var html = $('<div></div>');

        object.movie=Object.assign({},object.movie||{});
        var state = {
            info: null,
            choice: { voice: 0, season: 0, quality:'auto' },
            verified:false,verifiedSeasons:Object.create(null),manualEpisodes:Object.create(null)
        };
        var header=null,seasonShelf=null,voiceControl=null,qualityControl=null,filterRows=[],customHeader=false,headerMenu=false;
        var focusIndex=0,playRun=0,playBusy=false,playModal=false,sharedUnsubscribe=null,verifyRun=0;
        function active(){var a=Lampa.Activity.active();return !onlineDestroyed&&a&&a.activity===self.activity;}
        function currentPlay(run){return active()&&run===playRun;}
        function cancelPlay(){
            playRun++;playBusy=false;
            if(playModal){playModal=false;Lampa.Modal.close();}
        }
        function syncApi(){
            var api=window.LampaSyncPro;
            return api&&api.episodeViewVersion===1&&typeof api.getEpisodeView==='function'?api:null;
        }
        function scopeStamp(){
            var api=syncApi(),st=api&&typeof api.status==='function'?api.status():null;
            return st&&st.authenticated?JSON.stringify([st.device,st.email,getDomain(),getBridge(),getBridgeToken()]):'';
        }
        function currentMedia(){return state.info?rezkaShadowMediaKey(object.movie,object.rezka_shadow_card,state.info.is_series):'';}
        function sharedKey(season,ep){return state.info?rezkaEpisodeKey(state.info,season,ep):'';}
        function sharedAllowed(key){return !!(key&&state.sharedStamp&&state.sharedStamp===scopeStamp()&&
            (state.manualEpisodes[key]||state.verified&&(key==='movie'||state.verifiedSeasons[key.split(':')[0]])));}
        function sharedView(season,ep){
            var api=syncApi(),key=sharedKey(season,ep),media=currentMedia();
            if(api&&media&&sharedAllowed(key)){var v=api.getEpisodeView(media,key);if(v&&v.known)return v;}
            var r=state.legacyResume;
            if(r&&String(r.season||'')===String(season&&season.id||'')&&String(r.episode||'')===String(ep&&ep.episode_id||'')){
                var p=Number(r.position),d=Number(r.duration);
                return {status:r.status==='completed'?'done':'started',local:true,position_seconds:d>0&&p>=0&&p<=d?p:null,duration_seconds:d>0?d:null,percent:d>0&&p>=0&&p<=d?p/d*100:null};
            }
            return {status:'unknown'};
        }
        function repaint(){if(!onlineDestroyed&&state.info&&active()&&!playBusy&&!headerMenu){buildList();if(customHeader)Lampa.Controller.toggle('content');}}
        function checkShared(){
            var api=syncApi(),info=state.info,media=currentMedia(),stamp=scopeStamp(),run=++verifyRun;
            if(!api||!media||!stamp||typeof api.verifyHDRezkaCard!=='function')return;
            if(state.sharedStamp!==stamp){state.verified=false;state.verifiedSeasons=Object.create(null);state.manualEpisodes=Object.create(null);}
            state.sharedStamp=stamp;
            Promise.resolve(state.verified||api.verifyHDRezkaCard(media,String(info.film_id))).then(function(ok){
                if(onlineDestroyed||run!==verifyRun||state.info!==info||scopeStamp()!==stamp)return false;
                state.verified=ok===true;
                if(!state.verified||!info.is_series)return state.verified;
                var season=info.season[state.choice.season],sn=rezkaEpisodeNumber(season&&season.name,'season');
                if(sn===null||typeof api.verifyEpisodeNumbers!=='function')return false;
                var key='s'+sn;
                if(state.verifiedSeasons[key])return true;
                var list=info.episode.filter(function(e){return String(e.season_id)===String(season.id);});
                if(!list.length||list.some(function(e){return !rezkaEpisodeKey(info,season,e);}))return false;
                return Promise.resolve(api.verifyEpisodeNumbers(media,sn,list.map(function(e){return rezkaEpisodeNumber(e.name,'episode');}))).then(function(valid){
                    if(!onlineDestroyed&&run===verifyRun&&state.info===info&&scopeStamp()===stamp)state.verifiedSeasons[key]=valid===true;
                    return valid;
                });
            }).then(function(){if(!onlineDestroyed&&run===verifyRun&&scopeStamp()===stamp)repaint();}).catch(function(){});
            if(!sharedUnsubscribe&&typeof api.onChange==='function')sharedUnsubscribe=api.onChange(repaint);
        }
        function markShared(season,ep){
            var api=syncApi(),media=currentMedia(),key=sharedKey(season,ep),stamp=scopeStamp(),info=state.info;
            if(!api||!media||!key||!stamp||typeof api.markEpisode!=='function'){Lampa.Noty.show('Sync Pro: не подтверждена карточка или номер серии');return;}
            var view=sharedView(season,ep),want=!(view.status==='done'||view.status==='inferred');
            function apply(){
                if(!active()||state.info!==info||scopeStamp()!==stamp||currentMedia()!==media)return;
                if(state.sharedStamp!==stamp){state.verified=false;state.verifiedSeasons=Object.create(null);state.manualEpisodes=Object.create(null);}
                state.sharedStamp=stamp;
                if(api.markEpisode(media,key,want)){state.manualEpisodes[key]=true;repaint();}
                else Lampa.Noty.show('Sync Pro: отметка не сохранена');
            }
            if(sharedAllowed(key)){apply();return;}
            if(!Lampa.Select||!Lampa.Select.show)return;
            Lampa.Select.show({title:'Подтвердить соответствие TMDB: '+String(object.movie.title||object.movie.name||'')+' · '+key,
                items:[{title:'Отмена'},{title:want?'Подтвердить и отметить просмотренной':'Подтвердить и снять отметку',approve:true}],
                onBack:function(){if(active())Lampa.Controller.toggle('content');},onSelect:function(a){if(a&&a.approve)apply();if(active())Lampa.Controller.toggle('content');}});
        }
        function uiAction(b,fn){
            var last=-Infinity;
            function invoke(e){if(e){if(e.preventDefault)e.preventDefault();if(e.stopPropagation)e.stopPropagation();if(e.stopImmediatePropagation)e.stopImmediatePropagation();}
                var now=Date.now();if(now-last<250)return;last=now;if(active())fn();}
            b.on('hover:enter',invoke);
            if(b[0]&&b[0].addEventListener)b[0].addEventListener('click',invoke,true);else b.on('click',invoke);
        }
        function directControl(label,fn){
            var b=$('<div class="simple-button simple-button--filter selector rezka-ui-control-v1"></div>').text(label);
            uiAction(b,fn);return b;
        }
        function openFilter(key){
            if(headerMenu||!active()||!Lampa.Select)return;
            var row=filterRows.filter(function(r){return r.stype===key;})[0];if(!row)return;
            headerMenu=true;
            function close(){headerMenu=false;if(active())Lampa.Controller.toggle('content');}
            function escape(s){return String(s||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
            try{Lampa.Select.show({title:'HDRezka · '+row.title,items:row.items.map(function(x){return Object.assign({},x,{title:escape(x.title)});}),onBack:close,onSelect:function(x){headerMenu=false;if(active())filter.onSelect('filter',row,x);}});}
            catch(ignore){close();}
        }
        function updateHeader(){
            if(!customHeader)return;
            var season=filterRows.filter(function(r){return r.stype==='season';})[0],voice=filterRows.filter(function(r){return r.stype==='voice';})[0];
            seasonShelf.empty();
            if(season)season.items.forEach(function(v){
                var b=directControl(v.title,function(){filter.onSelect('filter',season,v);});
                b.attr('style','flex:0 0 auto;white-space:nowrap;'+(v.selected?'background:#27845c;color:#fff;':''));
                b.on('hover:focus',function(){var el=b[0];if(el&&el.scrollIntoView)el.scrollIntoView({block:'nearest',inline:'nearest'});});seasonShelf.append(b);
            });
            voiceControl.text('Озвучка: '+(voice?voice.subtitle:'—')+' ▾');
            qualityControl.text('Качество: '+(state.choice.quality==='auto'?'Авто':state.choice.quality)+' ▾');
        }
        var onlineInitialized = false;
        var onlineDestroyed = false;

        this.create = function () {
            scroll.minus();
            files.appendFiles(scroll.render());
            var search=filter.render();
            customHeader=!!(search&&typeof search.attr==='function');
            if(customHeader){
                header=$('<div style="display:flex;flex-direction:column;gap:.45em;min-width:0"></div>');
                seasonShelf=$('<div style="display:flex;gap:.4em;overflow-x:auto;max-width:100%;padding:.15em 0;white-space:nowrap"></div>');
                var actions=$('<div style="display:flex;align-items:center;gap:.4em;min-width:0;max-width:100%"></div>');
                search.attr('style','flex:0 0 auto;min-width:0;max-width:25%;');
                voiceControl=directControl('Озвучка',function(){openFilter('voice');}).attr('style','display:block;flex:1 1 0;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;');
                qualityControl=directControl('Качество: Авто',function(){openFilter('quality');}).attr('style','flex:0 0 auto;max-width:40%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;');
                actions.append(search);actions.append(voiceControl);actions.append(qualityControl);header.append(seasonShelf);header.append(actions);files.appendHead(header);
                filter.set('filter',[]);filter.set('sort',[]);
            }else files.appendHead(search);

            filter.onSearch = function (value) {
                Lampa.Activity.replace({ search: value, clarification: true });
            };
            filter.onBack = function () { self.start(); };

            return this.render();
        };

        this.render = function () { return files.render(); };

        var self = this;

        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;
            if (!onlineInitialized) {
                onlineInitialized = true;
                try {
                    this.initialize();
                } catch (initError) {
                    console.log('REZKA', 'online initialize error', initError);
                    this.activity.loader(false);
                    showError('HDRezka: ' + (initError.message || initError));
                    this.activity.toggle();
                }
            }
            if (object.movie && Lampa.Background && Lampa.Background.immediately &&
                Lampa.Utils && Lampa.Utils.cardImgBackgroundBlur) {
                Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(object.movie));
            }
            Lampa.Controller.add('content', {
                toggle: function () {
                    var root=files.render(),rows=html.find('.online.selector');
                    Lampa.Controller.collectionSet(customHeader?root:scroll.render(),root);
                    Lampa.Controller.collectionFocus(rows&&rows.length&&typeof rows.eq==='function'?rows.eq(Math.min(focusIndex,rows.length-1)):false,customHeader?root:scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                left: function () { Lampa.Controller.toggle('menu'); },
                right: function () { Navigator.move('right'); },
                back: this.back
            });
            Lampa.Controller.toggle('content');
        };

        this.pause = function () {cancelPlay();};
        this.stop = function () {cancelPlay();};
        this.back = function () {cancelPlay();Lampa.Activity.backward();};
        this.destroy = function () {
            onlineDestroyed = true;verifyRun++;cancelPlay();
            if(typeof sharedUnsubscribe==='function')sharedUnsubscribe();
            sharedUnsubscribe=null;if(header)header.remove();
            network.clear();
            scroll.destroy();
            files.destroy();
            filter.destroy();
            html.remove();
        };

        // search & render flow ---------------------------------
        function showError(msg) {
            if (onlineDestroyed) return;
            html.empty();
            if (Lampa.Empty) {
                try {
                    var empty = new Lampa.Empty({ text: msg });
                    html.append(empty.render());
                } catch (e) { $('<div class="rezka-fav-msg"></div>').text(msg).appendTo(html); }
            } else $('<div class="rezka-fav-msg"></div>').text(msg).appendTo(html);
            scroll.append(html);
            if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show('HDRezka: ' + msg);
        }

        function rezkaVoiceLabel(voice) {
            if (!voice) return '';
            return String(voice.name || '') + (voice.premium ? ' · 🔒 Premium' : '');
        }

        function rezkaApplyResume(info, resume) {
            if (!resume) return false;
            var voiceId = String(resume.translator || '');
            var voiceName = String(resume.voice || '').toLowerCase().trim();
            var seasonId = String(resume.season || '');
            var episodeId = String(resume.episode || '');
            var voiceIndex = info.voice.findIndex(function (v) {
                return voiceId ? String(v.id) === voiceId :
                    !!voiceName && String(v.name || '').toLowerCase().trim() === voiceName;
            });
            if (voiceIndex >= 0) state.choice.voice = voiceIndex;
            var seasonIndex = info.season.findIndex(function (v) {
                return seasonId && String(v.id) === seasonId;
            });
            if (seasonIndex >= 0) state.choice.season = seasonIndex;
            if (episodeId) object.movie.rezka_resume_episode = episodeId;
            if (seasonId) object.movie.rezka_resume_season = seasonId;
            if (voiceId) object.movie.rezka_resume_translator = voiceId;
            if (voiceName) object.movie.rezka_resume_voice = resume.voice;
            var seconds = Number(resume.position) || 0;
            object.movie.rezka_resume_position = resume.status === 'completed' ? 0 : seconds;
            object.movie.rezka_resume_film_id=String(info.film_id||'');
            return voiceIndex >= 0 || seasonIndex >= 0 || !!episodeId;
        }

        function buildList() {
            html.empty();
            if (!state.info) return;
            var info = state.info;

            var voice = info.voice[state.choice.voice] || info.voice[0];
            var season = info.season[state.choice.season];

            var items = [];
            if (info.is_series) {
                if (!season) {
                    showError('Не удалось определить сезоны сериала на HDRezka');
                    return;
                }
                items = info.episode.filter(function (e) { return String(e.season_id) === String(season.id); });
                // Preserve episode order. A continuation changes focus, not list order.
                if(items.every(function(e){return rezkaEpisodeNumber(e.name,'episode')!==null;}))
                    items=items.slice().sort(function(a,b){return rezkaEpisodeNumber(a.name,'episode')-rezkaEpisodeNumber(b.name,'episode');});
                if (!items.length) {
                    showError('Список серий не найден на странице HDRezka');
                    return;
                }
            } else {
                items = [{ name: 'Смотреть фильм', episode_id: 0, season_id: 0, _movie: true }];
            }

            items.forEach(function (ep,index) {
                // Lampa.Utils.escape does not exist in standard Lampa.
                // jQuery.text() safely escapes HTML, including untrusted episode names.
                var item = $('<div class="online selector"></div>');
                var resumeRow = object.movie &&
                    String(object.movie.rezka_resume_episode || '') === String(ep.episode_id) &&
                    String(object.movie.rezka_resume_season || '') === String(season && season.id || '');
                $('<div class="online__title"></div>').text(
                    (resumeRow ? '▶ Продолжить · ' : '') + String(ep.name || '')
                ).appendTo(item);
                $('<div class="online__quality"></div>').text(rezkaVoiceLabel(voice)).appendTo(item);
                if(customHeader||syncApi())episodeUiButtonV1(item,sharedView(season,ep),function(){markShared(season,ep);});
                item.on('hover:long',function(){markShared(season,ep);});
                item.on('hover:focus',function(){focusIndex=index;if(scroll.update)scroll.update(item);});
                item.on('hover:enter', function () {
                    if(!active()||playBusy||state.info!==info)return;
                    state.userTouched=true;focusIndex=index;playBusy=true;var run=++playRun,stamp=JSON.stringify([getDomain(),getBridge(),getBridgeToken()]),quality=state.choice.quality;
                    function valid(){return currentPlay(run)&&state.info===info&&stamp===JSON.stringify([getDomain(),getBridge(),getBridgeToken()]);}
                    function finish(){if(!currentPlay(run))return false;playBusy=false;if(playModal){playModal=false;Lampa.Modal.close();}return valid();}
                    playModal=true;
                    Lampa.Modal.open({
                        title: 'HDREZKA',
                        html: $('<div style="padding:1em">Получаем ссылку…</div>'),
                        size: 'small',
                        onBack: function () { cancelPlay(); if(active())Lampa.Controller.toggle('content'); }
                    });
                    getStream(info, voice,
                        info.is_series ? season : null,
                        info.is_series ? ep : null,
                        function (data) {
                            if(!finish())return;
                            var watchMovie=Object.assign({},object.movie||{},{
                                rezka_resume_position:object.rezka_cloud_resume?rezkaCloudResumePosition(state.cloudResume,info,voice,season,ep):rezkaExactResumePosition(object.movie,info,voice,season,ep)
                            });
                            if(quality!=='auto'){
                                var label=Object.keys(data.quality||{}).filter(function(k){return k.toLowerCase()===quality.toLowerCase();})[0];
                                if(!label){Lampa.Noty.show('HDRezka: выбранное качество недоступно для серии');return;}
                                data=Object.assign({},data,{file:data.quality[label],quality:{[label]:data.quality[label]}});
                            }
                            var play = {
                                url: data.file,
                                title: object.movie.title || object.movie.name || '',
                                quality: data.quality,
                                subtitles: data.subtitles
                            };
                            rezkaShadowPrepare(info, object.movie || {}, voice,
                                info.is_series ? season : null,
                                info.is_series ? ep : null, play, object.rezka_shadow_card);
                            rezkaWatchLaunch(info, watchMovie, voice,
                                info.is_series ? season : null,
                                info.is_series ? ep : null, data.file,play.__lsp_hdrezka_shadow_v1);
                            Lampa.Player.play(play);
                            Lampa.Player.playlist([{
                                url: data.file,
                                title: object.movie.title || object.movie.name || '',
                                quality: data.quality,
                                subtitles: data.subtitles
                            }]);
                        },
                        function (msg) {
                            if(finish())Lampa.Noty.show('HDREZKA: ' + msg);
                        });
                });
                html.append(item);
            });
            scroll.append(html);
            Lampa.Controller.enable('content');
        }

        function buildFilter() {
            if (!state.info) return;
            var info = state.info;
            var f = {
                voice: info.voice.map(function (v) { return rezkaVoiceLabel(v); })
            };
            if (info.is_series) {
                f.season = info.season.map(function (s) { return s.name; });
            }
            filterRows=Object.keys(f).map(function (key) {
                return {
                    title: key === 'voice' ? 'Озвучка' : 'Сезон',
                    subtitle: f[key][state.choice[key]] || '—',
                    stype: key,
                    noselect: true,
                    items: f[key].map(function (label, index) {
                        return { title: label, index: index, selected: index === state.choice[key] };
                    })
                };
            });
            if(customHeader){
                filterRows.push({title:'Качество',stype:'quality',subtitle:state.choice.quality,items:['auto','360p','480p','720p','1080p'].map(function(v,i){return {title:v==='auto'?'Авто (максимальное)':v,index:i,value:v,selected:state.choice.quality===v};})});
                updateHeader();
            }else filter.set('filter',filterRows);
            filter.onSelect = function (type, a, b) {
                if (type !== 'filter' || !a || !a.stype || !b || typeof b.index !== 'number') return;
                cancelPlay();
                if(a.stype==='quality'){var q=filterRows.filter(function(x){return x.stype==='quality';})[0];if(!q||!q.items[b.index])return;state.choice.quality=q.items[b.index].value;}
                else {if(!f[a.stype]||!f[a.stype][b.index])return;state.choice[a.stype]=b.index;}
                state.userTouched = true;
                if(state.info&&state.info.film_id)Lampa.Storage.set('rezka_quality_'+state.info.film_id,state.choice.quality);
                if (object.rezka_cloud_resume) state.cloudResume=null;
                if (a.stype === 'season') focusIndex=0;
                buildFilter();
                try { buildList(); checkShared(); }
                catch (renderError) {
                    console.log('REZKA', 'HDRezka player render failed', renderError);
                    showError('Ошибка отображения серий: ' + (renderError.message || renderError));
                }
            };
        }

        this.initialize = function () {
            this.activity.loader(true);
            var movie = object.movie || {};
            var title = movie.title || movie.name || '';
            var year = String(movie.release_date || movie.first_air_date || movie.year || '').slice(0, 4);
            function load(url) {
                fetchFilmPage(url, function (info) {
                    if (onlineDestroyed) return;
                    var expectedKind=String(movie.media_type||movie.type||object.rezka_shadow_card&&object.rezka_shadow_card.method||'');
                    if(expectedKind==='series')expectedKind='tv';
                    if(!expectedKind&&movie.first_air_date)expectedKind='tv';
                    if(!expectedKind&&movie.release_date)expectedKind='movie';
                    if((expectedKind==='tv'||expectedKind==='movie')&&(expectedKind==='tv')!==!!info.is_series){
                        self.activity.loader(false);showError('HDRezka: тип произведения не совпадает с карточкой');self.activity.toggle();return;
                    }
                    state.info = info;
                    state.verified=false;state.verifiedSeasons=Object.create(null);state.manualEpisodes=Object.create(null);state.legacyResume=null;
                    var preferred=Lampa.Storage.get('rezka_quality_'+info.film_id,'auto');
                    state.choice.quality=['auto','360p','480p','720p','1080p'].indexOf(preferred)>=0?preferred:'auto';
                    // Preserve HDRezka's initially selected translator rather than assuming index 0.
                    var defaultIndex = info.voice.findIndex(function (v) {
                        return String(v.id) === String(info.default_voice_id);
                    });
                    state.choice.voice = defaultIndex >= 0 ? defaultIndex : 0;
                    if (object.rezka_cloud_resume) {
                        var selected=rezkaCloudResumeSelection(info, object.rezka_cloud_resume);
                        if (!selected) {
                            self.activity.loader(false);
                            showError('Облачное продолжение HDRezka: источник, серия или озвучка не совпадают');
                            self.activity.toggle();
                            return;
                        }
                        state.cloudResume=selected;
                        state.choice.voice=selected.voiceIndex;
                        state.choice.season=selected.seasonIndex;
                        // Copy the card before modifying resume presentation.
                        movie=object.movie=Object.assign({},movie,{
                            rezka_resume_episode:selected.episode,rezka_resume_season:selected.season,
                            rezka_resume_translator:selected.translator,rezka_resume_position:0
                        });
                    } else if ((movie.rezka_resume_episode || movie.rezka_resume_translator ||
                        movie.rezka_resume_voice)&&movie.rezka_url&&rezkaSiteURL(movie.rezka_url)&&
                        new URL(rezkaSiteURL(movie.rezka_url)).pathname===new URL(rezkaSiteURL(info.page_url)).pathname) {
                        rezkaApplyResume(info, {
                            season: movie.rezka_resume_season,
                            episode: movie.rezka_resume_episode,
                            translator: movie.rezka_resume_translator,
                            voice: movie.rezka_resume_voice,
                            position: movie.rezka_resume_position || 0
                        });
                    }
                    self.activity.loader(false);
                    try {
                        buildFilter();
                        buildList();
                        checkShared();
                    } catch (renderError) {
                        console.log('REZKA', 'player render error', renderError);
                        showError('Ошибка отображения плеера: ' + (renderError.message || renderError));
                    }
                    self.activity.toggle();

                    // Also restore selection when title was opened through a
                    // normal Lampa card instead of the HDRezka history screen.
                    if (getBridge() && !object.rezka_cloud_resume) {
                        rezkaWatchRead(function (records) {
                            if (onlineDestroyed || state.userTouched) return;
                            var page = rezkaSiteURL(info.page_url);
                            if (!page) return;
                            var path = new URL(page).pathname;
                            var record = records.filter(function (v) {
                                try { return new URL(v.url).pathname === path; }
                                catch (ignore) { return false; }
                            })[0];
                            if (!record) return;
                            state.legacyResume=record;
                            rezkaApplyResume(info, record);
                            buildFilter();
                            buildList();
                        }, function () {});
                    }
                }, function (msg) {
                    if (onlineDestroyed) return;
                    self.activity.loader(false);
                    showError(msg);
                    self.activity.toggle();
                });
            }
            // Сохранённая ссылка HDRezka точнее поиска по названию.
            if (movie.rezka_url) {
                var direct = rezkaSiteURL(movie.rezka_url);
                if (direct) { load(direct); return; }
            }
            searchRezka(title, year, function (items) {
                if (onlineDestroyed) return;
                if (!items.length) {
                    self.activity.loader(false);
                    showError('Ничего не найдено на HDREZKA');
                    self.activity.toggle();
                    return;
                }
                var wanted=String(title||'').trim().toLowerCase().replace(/ё/g,'е');
                var wantedKind=String(movie.media_type||movie.type||object.rezka_shadow_card&&object.rezka_shadow_card.method||'');
                if(wantedKind==='series'||!wantedKind&&movie.first_air_date)wantedKind='tv';
                if(!wantedKind&&movie.release_date)wantedKind='movie';
                var exact=items.filter(function(x){
                    var url=rezkaSiteURL(x.url);if(!url||!year||x.year!==year||String(x.title||'').trim().toLowerCase().replace(/ё/g,'е')!==wanted)return false;
                    if(wantedKind!=='tv'&&wantedKind!=='movie')return false;
                    var path=new URL(url).pathname;
                    return wantedKind==='tv'?/^\/(?:series|tv-series)\//i.test(path):/^\/films\//i.test(path);
                });
                if(exact.length===1){load(rezkaSiteURL(exact[0].url));return;}
                // Do not attach the first ambiguous search result to a TMDB card.
                html.empty();
                items.filter(function(x){return !!rezkaSiteURL(x.url);}).forEach(function(x){
                    var row=$('<div class="online selector"></div>');
                    $('<div class="online__title"></div>').text(x.title||'').appendTo(row);
                    $('<div class="online__quality"></div>').text(x.year||'').appendTo(row);
                    row.on('hover:enter',function(){if(active())load(rezkaSiteURL(x.url));});html.append(row);
                });
                scroll.append(html);self.activity.loader(false);self.activity.toggle();
            });
        };
    }

    /* ====================================================
     *  Register component & online source button
     * ==================================================== */
    function registerComponent() {
        if (Lampa.Component && Lampa.Component.add) {
            Lampa.Component.add('rezka_online', component);
        }
    }

    // Cloud resume is a request to select an exact provider tuple, never
    // permission to auto-play or to seek a different episode/translation.
    function rezkaCloudResumeSelection(info, rec) {
        if (!info || !rec || rec.source_kind !== 'hdrezka' || !rec.source_recipe ||
            !/^tmdb:(?:tv|movie):[1-9]\d{0,11}$/.test(String(rec.media_key || ''))) return null;
        var r = rec.source_recipe;
        var keys = ['film_id','season_id','episode_id','translator_id','voice_label'];
        if (Object.keys(r).length !== keys.length || keys.some(function(k){
            return !Object.prototype.hasOwnProperty.call(r,k);
        })) return null;
        if (!/^[1-9]\d{0,11}$/.test(r.film_id) ||
            !/^(?:0|[1-9]\d{0,11})$/.test(r.season_id) ||
            !/^(?:0|[1-9]\d{0,11})$/.test(r.episode_id) ||
            !/^(?:0|[1-9]\d{0,11})$/.test(r.translator_id) ||
            typeof r.voice_label !== 'string' || r.voice_label.length > 100 ||
            String(info.film_id) !== r.film_id ||
            rec.source_key !== ['hdrezka',r.film_id,r.season_id,r.episode_id,r.translator_id].join(':') ||
            rec.watched_state !== 'in_progress') return null;
        var isSeries = rec.media_key.indexOf('tmdb:tv:') === 0;
        if (isSeries !== !!info.is_series) return null;
        var voices = (info.voice || []).filter(function(v){return String(v.id) === r.translator_id;});
        if (voices.length !== 1) return null;
        var seasonIndex=0;
        if (isSeries) {
            var match=String(rec.episode_key || '').match(/^s(0|[1-9]\d{0,2}):e([1-9]\d{0,3})$/);
            if (!match) return null;
            var seasons=(info.season || []).filter(function(v){return String(v.id)===r.season_id;});
            var episodes=(info.episode || []).filter(function(v){
                return String(v.season_id)===r.season_id && String(v.episode_id)===r.episode_id;
            });
            if (seasons.length!==1 || episodes.length!==1) return null;
            function label(value, kind) {
                var m=String(value || '').trim().match(kind==='season'?
                    /^(?:сезон\s+(\d{1,3})|(\d{1,3})\s+сезон)$/i:
                    /^(?:серия\s+(\d{1,4})|(\d{1,4})\s+серия)$/i);
                return m ? Number(m[1] || m[2]) : -1;
            }
            if(label(seasons[0].name,'season')!==Number(match[1]) ||
               label(episodes[0].name,'episode')!==Number(match[2])) return null;
            seasonIndex=info.season.indexOf(seasons[0]);
        } else if(rec.episode_key!=='movie' || r.season_id!=='0' || r.episode_id!=='0') return null;
        var p=rec.position_seconds,d=rec.duration_seconds;
        if(!Number.isInteger(p)||!Number.isInteger(d)||p<0||d<0||p>86400||d>86400||
            (p>0&&(!d||p>d+30))) return null;
        return {film:r.film_id,season:r.season_id,episode:r.episode_id,translator:r.translator_id,
            voiceIndex:info.voice.indexOf(voices[0]),seasonIndex:seasonIndex,position:p};
    }
    function rezkaCloudResumePosition(selection,info,voice,season,episode) {
        if(!selection || String(info.film_id)!==selection.film ||
           String(voice && voice.id)!==selection.translator ||
           String(info.is_series ? season && season.id : '0')!==selection.season ||
           String(info.is_series ? episode && episode.episode_id : '0')!==selection.episode) return 0;
        return selection.position;
    }

    function openRezka(movie, fullContext, cloudResume) {
        Lampa.Activity.push({
            url: '',
            title: 'HDREZKA - ' + (movie.title || movie.name || ''),
            component: 'rezka_online',
            movie: movie,
            rezka_shadow_card: fullContext ? {id:fullContext.id,source:fullContext.source,method:fullContext.method} : null,
            rezka_cloud_resume: cloudResume || null,
            page: 1
        });
    }

    function addOnlineSource() {
        // Регистрация в Lampa.Online (источник в стандартной кнопке «Онлайн»)
        var source = {
            title: 'HDREZKA',
            search: function (movie, oncomplite) {
                openRezka(movie);
                oncomplite && oncomplite([]);
            },
            onContextMenu: function () { return { name: 'HDREZKA' }; }
        };
        if (Lampa.Online && Lampa.Online.register) {
            Lampa.Online.register('rezka', source);
        }
    }

    /* ====================================================
     *  HDRezka card shortcut and native Lampa "Источник" entry.
     *  Both are independent; the native "Смотреть" button stays first.
     *  Lampa builds the source menu from .buttons--container.
     * ==================================================== */
    function rezkaButtonEnabled(key) {
        var value = Lampa.Storage.get(key, true);
        return value !== false && value !== 'false' && value !== 0 && value !== '0';
    }

    function rezkaApplyButtonVisibility(key) {
        if (typeof $ !== 'function') return;
        var selector = key === STORAGE.cardButton ?
            '.full-start-new__buttons .view--rezka, .full-start__buttons .view--rezka' :
            '.buttons--container > .view--rezka-source';
        $(selector).toggleClass('hide', !rezkaButtonEnabled(key));
    }

    function rezkaPlaceSource(container, source) {
        // Other plugins may insert "Продолжить" in any position. Match both
        // the usual class and the displayed title, without relying on a hash.
        var resume = null;
        var online = null;
        var trailer = null;
        container.children('.full-start__button').each(function () {
            var item = $(this);
            if (item.hasClass('view--rezka-source')) return;
            var title = String(item.text() || '').trim();
            if (item.hasClass('view--continue') ||
                item.hasClass('button--continue') ||
                /продолжить/i.test(title)) {
                resume = item;
            } else if (!online && (/^онлайн/i.test(title) ||
                item.hasClass('view--online'))) {
                online = item;
            } else if (!trailer && (/^трейлер/i.test(title) ||
                item.hasClass('view--trailer'))) {
                trailer = item;
            }
        });
        if (resume) resume.after(source);
        else if (online) online.before(source);
        else if (trailer) trailer.before(source);
        else container.append(source);
    }

    // One font-independent HD glyph for the card and the native source menu.
    function rezkaHDIcon(sourceBadge) {
        return '<svg width="24" height="24" viewBox="0 0 24 24" ' +
            'class="' + (sourceBadge ? 'rezka-source-icon' : 'button__icon') + '" ' +
            'fill="none" aria-hidden="true" focusable="false" ' +
            'xmlns="http://www.w3.org/2000/svg">' +
            (sourceBadge ?
                '<rect x="0.5" y="2" width="23" height="20" rx="4" fill="#c62828"/>' : '') +
            '<path d="M4 7v10M4 12h6M10 7v10M14 7h2a5 5 0 0 1 0 10h-2V7z" ' +
            'stroke="' + (sourceBadge ? '#fff' : 'currentColor') + '" ' +
            'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
            '</svg>';
    }

    function addCardButton() {
        var styleId = 'rezka-plugin-style';
        if (!document.getElementById(styleId)) {
            var st = document.createElement('style');
            st.id = styleId;
            st.textContent =
                '.full-start-new__buttons .view--rezka,.full-start__buttons .view--rezka{' +
                'background:linear-gradient(135deg,#d63840,#af1723)!important;' +
                'color:#fff!important;order:0!important}' +
                '.full-start-new__buttons .view--rezka.focus,.full-start__buttons .view--rezka.focus{' +
                'background:#de4048!important;color:#fff!important}' +
                '.view--rezka .button__icon{margin-right:.4em}';
            document.head.appendChild(st);
        }

        Lampa.Listener.follow('full', function (e) {
            if (!e || e.type !== 'complite' || !e.object ||
                !e.object.activity || !e.object.activity.render) return;

            var root = e.object.activity.render();
            if (!root || !root.find) return;
            var movie = e.data && e.data.movie || e.object.card || {};
            var btnContainer = root.find('.full-start-new__buttons');
            if (!btnContainer.length) btnContainer = root.find('.full-start__buttons');

            if (btnContainer.length) {
                var cardBtn = root.find('.view--rezka');
                if (!cardBtn.length) {
                    var label = rezkaHDIcon(false) + '<span>HDREZKA</span>';
                    cardBtn = $('<div class="full-start__button selector view--rezka">' +
                        label + '</div>');
                    cardBtn.on('hover:enter', function () { openRezka(movie, e.object); });
                }
                var play = btnContainer.find('.button--play').first();
                if (play.length) play.after(cardBtn);
                else btnContainer.prepend(cardBtn);
                cardBtn.toggleClass('hide', !rezkaButtonEnabled(STORAGE.cardButton));
            }

            var sourceContainer = root.find('.buttons--container').first();
            if (sourceContainer.length) {
                var sourceBtn = sourceContainer.children('.view--rezka-source');
                if (!sourceBtn.length) {
                    var sourceIcon = rezkaHDIcon(true);
                    sourceBtn = $('<div class="full-start__button selector view--rezka-source">' +
                        sourceIcon + '<span>HDREZKA</span></div>');
                    sourceBtn.on('hover:enter', function () { openRezka(movie, e.object); });
                }
                rezkaPlaceSource(sourceContainer, sourceBtn);
                sourceBtn.toggleClass('hide', !rezkaButtonEnabled(STORAGE.sourceButton));
                // One deferred pass covers source buttons registered by other
                // extensions later in the same "full:complite" notification.
                setTimeout(function () {
                    if (sourceBtn.closest('.buttons--container').length) {
                        rezkaPlaceSource(sourceContainer, sourceBtn);
                    }
                }, 0);
            }
            // Do not steal focus from the native play button.
        });
    }


    /* ====================================================
     * HDRezka Favorites: collections and items from /favorites/
     * ==================================================== */
    function rezkaSiteURL(href) {
        try {
            var root = new URL(getDomain());
            var url = new URL(String(href || ''), root.href + '/');
            if (!/^https?:$/.test(url.protocol) || url.host !== root.host) return '';
            return url.href;
        } catch (e) { return ''; }
    }

    function rezkaPosterURL(href) {
        try {
            var url = new URL(String(href || ''), getDomain() + '/');
            return /^https?:$/.test(url.protocol) ? url.href : '';
        } catch (e) { return ''; }
    }

    function rezkaFetchFavorites(path, done) {
        var url = rezkaSiteURL(path);
        if (!url) { done('Некорректный адрес коллекции'); return null; }
        var net = new Lampa.Reguest();
        var canceled = false;
        try {
            net.timeout(15000);
            if (getBridge()) return bridgeRequest(proxify(url), false, function (result) {
                if (!canceled) done(null, result);
            }, function (message) { if (!canceled) done(message); });
            net.silent(proxify(url), function (result) {
                if (!canceled) done(null, typeof result === 'string' ? result : String(result || ''));
            }, function (err) {
                if (!canceled) {
                    var status = err && err.status || 0;
                    done(status ? 'HTTP/сеть ' + status :
                        'CORS или недоступное зеркало. На iOS может понадобиться доверенный HTTPS-прокси');
                }
            }, false, { dataType: 'text', withCredentials: true });
        } catch (e) { done(e.message || 'Ошибка запроса'); }
        return { abort: function () { canceled = true; if (net.clear) net.clear(); } };
    }

    function rezkaParseFavorites(html, page) {
        var out = { cats: [], items: [], next: false, error: '' };
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); }
        catch (e) { out.error = 'Ошибка HTML'; return out; }
        if (doc.querySelector('#challenge-form, .cf-challenge') ||
            /just a moment|checking your browser|attention required/i.test(doc.title || '')) {
            out.error = 'Cloudflare заблокировал страницу'; return out;
        }
        if (doc.querySelector('form[action*="login"] input[name="login_password"]')) {
            out.error = 'Сессия истекла, войдите повторно'; return out;
        }
        var categories = doc.querySelectorAll('a.b-favorites_content__cats_list_link');
        for (var i = 0; i < categories.length; i++) {
            var link = categories[i], url = rezkaSiteURL(link.getAttribute('href'));
            var id = url && new URL(url).pathname.match(/^\/favorites\/(\d+)\/?$/);
            if (!id) continue;
            var name = link.querySelector('.name'), count = link.querySelector('.num-holder');
            out.cats.push({ id: id[1], name: (name ? name.textContent : link.textContent).trim(),
                count: count ? count.textContent.trim() : '' });
        }
        var cards = doc.querySelectorAll('.b-content__inline_item');
        for (var j = 0; j < cards.length; j++) {
            var card = cards[j], a = card.querySelector('.b-content__inline_item-link a[href]');
            if (!a) continue;
            var href = rezkaSiteURL(a.getAttribute('href'));
            if (!href) continue;
            var picture = card.querySelector('.b-content__inline_item-cover img');
            var meta = card.querySelector('.b-content__inline_item-link div');
            var year = (meta && meta.textContent || '').match(/\b(?:19|20)\d{2}\b/);
            var title = (a.getAttribute('title') || a.textContent || '').trim();
            if (!title) continue;
            out.items.push({
                title: title, year: year ? year[0] : '', url: href,
                poster: picture ? rezkaPosterURL(picture.getAttribute('data-src') ||
                    picture.getAttribute('data-original') || picture.getAttribute('src')) : ''
            });
        }
        var links = doc.querySelectorAll('.b-navigation a[href], .b-pagination a[href]');
        for (var k = 0; k < links.length; k++) {
            var next = rezkaSiteURL(links[k].getAttribute('href'));
            if (next && new RegExp('/page/' + (page + 1) + '/?(?:$|[?#])').test(next)) {
                out.next = true; break;
            }
        }
        if (!doc.querySelector('.b-favorites_content, .b-favorites_content__cats_list_link, .b-content__inline_item') &&
            !doc.querySelector('a[href*="/logout/"], .b-header__user')) {
            out.error = 'Не удалось подтвердить доступ к избранному';
        }
        return out;
    }

    function rezkaFavoritesOpen(category, page) {
        Lampa.Activity.push({
            url: '', title: 'Избранное HDRezka', component: 'rezka_favorites',
            rezka_category: category || '', rezka_page: page || 1, page: 1
        });
    }

    function rezkaOpenLampaCard(item) {
        var name = String(item.title || '').trim();
        if (!name) { Lampa.Noty.show('HDRezka: отсутствует название'); return; }
        function fallback() { rezkaOpenLampaSearch(name); }
        if (!Lampa.Api || typeof Lampa.Api.search !== 'function') { fallback(); return; }

        function norm(value) {
            return String(value || '').toLowerCase().replace(/ё/g, 'е')
                .replace(/[^a-zа-я0-9]/g, '');
        }
        var target = norm(name);
        var targetYear = parseInt(item.year, 10) || 0;

        // Lampa.Api.search returns {movie:{results:[]}, tv:{results:[]}},
        // not {results:[]}. Preserve media type when opening the full card.
        Lampa.Api.search({ query: encodeURIComponent(name) }, function (answer) {
            var list = [];
            ['movie', 'tv'].forEach(function (kind) {
                var group = answer && answer[kind];
                var rows = group && group.results || [];
                rows.forEach(function (candidate) {
                    if (candidate && candidate.id) list.push({ data: candidate, kind: kind });
                });
            });
            var found = list.filter(function (entry) {
                var x = entry.data;
                var titles = [x.title, x.name, x.original_title, x.original_name];
                if (!titles.some(function (title) { return norm(title) === target; })) return false;
                var year = parseInt((x.release_date || x.first_air_date || '').slice(0, 4), 10);
                return !targetYear || !year || Math.abs(targetYear - year) <= 1;
            })[0];
            if (!found) { fallback(); return; }
            Lampa.Activity.push({
                url: found.kind + '/' + found.data.id,
                title: found.data.title || found.data.name || name,
                component: 'full', id: found.data.id,
                method: found.kind, source: 'tmdb', card: found.data, page: 1
            });
        });
    }

    function rezkaOpenLampaSearch(query) {
        if (Lampa.Search && Lampa.Search.open) Lampa.Search.open({ input: query });
        else Lampa.Activity.push({
            url: 'search/multi?query=' + encodeURIComponent(query),
            title: 'Поиск: ' + query, component: 'category_full',
            source: 'tmdb', page: 1
        });
    }

    function rezkaFavoritesComponent(object) {
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        // Native Lampa layout: hide the unrelated movie info sidebar.
        // The explorer becomes full-width via its built-in explorer--fullsize class.
        object.params = object.params || {};
        object.params.noinfo = true;
        var explorer = new Lampa.Explorer(object);
        var html = $('<div class="rezka-fav-page"></div>');
        var xhr = null, destroyed = false, initialized = false, self = this;
        var nextPage = 0, paging = false, retryAfter = 0, gridRoot = null, seen = {};
        this.create = function () {
            scroll.onEnd = loadNextPage;
            scroll.minus();
            explorer.appendFiles(scroll.render());
            return this.render();
        };
        this.render = function () { return explorer.render(); };
        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;
            // Activity does not call initialize() for custom components.
            // Without this the page opens but never requests favorites.
            if (!initialized) {
                initialized = true;
                try {
                    this.initialize();
                } catch (error) {
                    console.log('REZKA', 'favorites initialize error', error);
                    finish('Не удалось открыть избранное: ' + (error.message || error));
                }
            }
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), explorer.render());
                    Lampa.Controller.collectionFocus(false, scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                left: function () { Lampa.Controller.toggle('menu'); },
                right: function () { Navigator.move('right'); },
                back: this.back
            });
            Lampa.Controller.toggle('content');
        };
        this.pause = function () {};
        this.stop = function () {};
        this.back = function () { Lampa.Activity.backward(); };
        this.destroy = function () {
            destroyed = true;
            if (xhr) xhr.abort();
            scroll.destroy();
            explorer.destroy();
            html.remove();
        };
        function row(title, description, poster, click) {
            var e = $('<div class="online selector rezka-fav-row"></div>');
            if (poster) $('<img class="rezka-fav-cover" alt="">').attr('src', poster).appendTo(e);
            var info = $('<div></div>').appendTo(e);
            $('<div class="online__title"></div>').text(title).appendTo(info);
            if (description) $('<div class="online__quality"></div>').text(description).appendTo(info);
            e.on('hover:enter', click).appendTo(html);
        }
        // Native Lampa poster-card layout for HDRezka favorites only.
        // Categories and "Досмотреть" intentionally keep their text rows.
        function posterCard(item, click, target) {
            var card = $('<div class="card selector layer--visible layer--render rezka-fav-card"></div>');
            var view = $('<div class="card__view"></div>').appendTo(card);
            if (item.poster) {
                $('<img class="card__img" alt="">')
                    .attr('src', item.poster).appendTo(view);
            } else {
                $('<div class="rezka-fav-no-poster"></div>')
                    .text('Нет постера').appendTo(view);
            }
            $('<div class="card__title"></div>').text(item.title || '').appendTo(card);
            if (item.year) $('<div class="card__age"></div>').text(item.year).appendTo(card);
            card.on('hover:enter', click).appendTo(target);
            return card;
        }
        function finish(message) {
            if (destroyed) return;
            if (message) {
                $('<div class="rezka-fav-msg"></div>').text(message).appendTo(html);
                if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show('HDRezka: ' + message);
            }
            scroll.append(html);
            self.activity.loader(false);
            self.activity.toggle();
        }
        function appendMovie(item, initial) {
            if (!gridRoot || !item || !item.title) return false;
            var url = rezkaSiteURL(item.url);
            if (!url) return false;
            var key = new URL(url).pathname;
            if (seen[key]) return false;
            seen[key] = true;
            var card = posterCard(item, function () {
                Lampa.Select.show({
                    title: item.title,
                    items: [
                        { title: 'Смотреть на HDRezka', action: 'watch' },
                        { title: 'Открыть карточку Lampa', action: 'card' }
                    ],
                    onBack: function () { Lampa.Controller.toggle('content'); },
                    onSelect: function (selected) {
                        if (selected.action === 'card') rezkaOpenLampaCard(item);
                        else openRezka({ title: item.title, year: item.year, rezka_url: item.url });
                    }
                });
            }, gridRoot);
            if (!initial && Lampa.Controller &&
                typeof Lampa.Controller.collectionAppend === 'function') {
                Lampa.Controller.collectionAppend(card);
            }
            return true;
        }
        function loadNextPage() {
            if (destroyed || !gridRoot || paging || !nextPage ||
                Date.now() < retryAfter) return;
            paging = true;
            var page = nextPage;
            var cat = object.rezka_category || '';
            var path = '/favorites/' + (/^\d+$/.test(cat) ? cat + '/' : '') +
                'page/' + page + '/';
            xhr = rezkaFetchFavorites(path, function (error, response) {
                if (destroyed) return;
                paging = false;
                if (error) {
                    retryAfter = Date.now() + 5000;
                    if (Lampa.Noty && Lampa.Noty.show)
                        Lampa.Noty.show('HDRezka: ошибка загрузки страницы ' + page);
                    return;
                }
                var data;
                try { data = rezkaParseFavorites(response, page); }
                catch (e) { data = {error: 'Ошибка разбора страницы'}; }
                if (data.error) {
                    retryAfter = Date.now() + 5000;
                    if (Lampa.Noty && Lampa.Noty.show)
                        Lampa.Noty.show('HDRezka: ' + data.error);
                    return;
                }
                var added = 0;
                data.items.forEach(function (item) {
                    if (appendMovie(item, false)) added++;
                });
                nextPage = data.next && added ? page + 1 : 0;
                if (Lampa.Layer && Lampa.Layer.visible)
                    Lampa.Layer.visible(scroll.render(true));
            });
        }
        this.initialize = function () {
            self.activity.loader(true);
            var cat = object.rezka_category || '';
            var page = Math.max(1, parseInt(object.rezka_page, 10) || 1);
            var root = !cat;
            var path = '/favorites/' + (/^\d+$/.test(cat) ? cat + '/' : '');
            if (page > 1) path += 'page/' + page + '/';
            xhr = rezkaFetchFavorites(path, function (error, response) {
                if (destroyed) return;
                if (error) { finish(error); return; }
                var data;
                try { data = rezkaParseFavorites(response, page); }
                catch (parseError) {
                    finish('Ошибка обработки списка: ' + (parseError.message || parseError));
                    return;
                }
                if (data.error) {
                    Lampa.Storage.set(STORAGE.status, 'error:' + data.error);
                    finish(data.error); return;
                }
                Lampa.Storage.set(STORAGE.status, 'logged');
                if (root) {
                    if (data.items.length) row('Все избранное', 'Общий список', '', function () {
                        rezkaFavoritesOpen('all', 1);
                    });
                    data.cats.forEach(function (category) {
                        row(category.name, category.count ? category.count + ' элементов' : 'Коллекция', '', function () {
                            rezkaFavoritesOpen(category.id, 1);
                        });
                    });
                    finish(data.cats.length || data.items.length ? '' : 'В аккаунте нет избранного.');
                    return;
                }
                var grid = $('<div class="rezka-fav-grid"></div>').appendTo(html);
                gridRoot = grid;
                data.items.forEach(function (item) { appendMovie(item, true); });
                nextPage = data.next ? page + 1 : 0;
                finish(data.items.length ? '' : 'Коллекция пуста.');
            });
        };
    }

    /* ====================================================
     * Account "Досмотреть": HDRezka /continue/ + Netlify sync entries.
     * The HDRezka page is READ ONLY. Lampa progress is stored separately.
     * ==================================================== */
    function rezkaParseContinue(html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var rows = doc.querySelectorAll('.b-videosaves__list_item[id^="videosave"]');
        var items = [], skipped = [];
        for (var i = 0; i < rows.length; i++) {
            var node = rows[i], link = node.querySelector('.td.title a[href]');
            if (!link) { skipped.push({index:i,reason:'missing_link'}); continue; }
            var url = rezkaSiteURL(link.getAttribute('href'));
            if (!url) { skipped.push({index:i,reason:'invalid_url'}); continue; }
            var copy = link.cloneNode(true);
            var subtitle = copy.querySelector('small');
            if (subtitle) subtitle.remove();
            var title = (copy.textContent || '').trim().replace(/\s+/g, ' ');
            if (!title) title=String(link.getAttribute('title')||'').trim().replace(/\s+/g,' ');
            if (!title || title.length>200) { skipped.push({index:i,reason:'missing_title'}); continue; }
            var info = node.querySelector('.td.info'), text = info ? info.textContent.trim() : '';
            var date = node.querySelector('.td.date');
            var action = info && info.querySelector('span');
            if (action) text = text.replace(action.textContent, '').trim();
            var poster = rezkaPosterURL(link.getAttribute('data-cover_url'));
            var details = node.querySelector('.td.title small');
            items.push({
                rowIndex:i, title: title, url: url, poster: poster,
                info: text, details: details ? details.textContent.trim() : '',
                date: date ? date.textContent.trim() : '',
                watched: !!node.querySelector('.i-sprt.view.watched'),
                source: 'hdrezka'
            });
        }
        if (!items.length &&
            !doc.querySelector('.b-videosaves, .b-videosaves__list_item') &&
            /loginForm|<title[^>]*>\s*(?:Вход|Login)/i.test(html)) {
            return { items: [], error: 'HDRezka требует повторной авторизации' };
        }
        return { items: items, skipped:skipped, rowCount:rows.length, error: '' };
    }

    function rezkaContinueHints(text) {
        text = String(text || '');
        var match = text.match(/(\d+)\s*сезон\s*(\d+)\s*серия/i) ||
            text.match(/сезон\s*(\d+)[^\d]+серия\s*(\d+)/i);
        return {
            season: match ? match[1] : '',
            episode: match ? match[2] : '',
            // Preserve studio names containing parentheses: "HDRezka Studio (18+)".
            voice: (text.match(/\d+\s*серия\s*\((.+)\)\s*$/i) ||
                text.match(/\(([^()]{2,100})\)\s*$/) || [])[1] || ''
        };
    }

    function rezkaContinueOpen() {
        Lampa.Activity.push({ url: '', title: 'Досмотреть HDRezka',
            component: 'rezka_continue', page: 1 });
    }

    function rezkaContinueComponent(object) {
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        // Native Lampa layout: hide the unrelated movie info sidebar.
        // The explorer becomes full-width via its built-in explorer--fullsize class.
        object.params = object.params || {};
        object.params.noinfo = true;
        var explorer = new Lampa.Explorer(object);
        var html = $('<div class="rezka-fav-page"></div>');
        var destroyed = false, initialized = false, self = this;
        var calls = [];
        this.create = function () {
            scroll.minus();
            explorer.appendFiles(scroll.render());
            return this.render();
        };
        this.render = function () { return explorer.render(); };
        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;
            if (!initialized) { initialized = true; this.initialize(); }
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), explorer.render());
                    Lampa.Controller.collectionFocus(false, scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                left: function () { Lampa.Controller.toggle('menu'); },
                right: function () { Navigator.move('right'); },
                back: this.back
            });
            Lampa.Controller.toggle('content');
        };
        this.pause = function () {};
        this.stop = function () {};
        this.back = function () { Lampa.Activity.backward(); };
        this.destroy = function () {
            destroyed = true;
            calls.forEach(function (call) { if (call && call.abort) call.abort(); });
            scroll.destroy(); explorer.destroy(); html.remove();
        };
        function draw(server, local, warning) {
            if (destroyed) return;
            html.empty();
            var combined = [], existing = {};
            (local || []).forEach(function (v) {
                if (!v || !v.url || !v.title) return;
                var safe = rezkaSiteURL(v.url);
                if (!safe) return;
                var entry = $.extend ? $.extend({}, v) : Object.assign({}, v);
                entry.url = safe; entry.source = 'lampa';
                existing[new URL(safe).pathname] = entry;
                combined.push(entry);
            });
            (server || []).forEach(function (v) {
                var key = new URL(v.url).pathname;
                if (existing[key]) {
                    if (!existing[key].poster) existing[key].poster = v.poster;
                    if (!existing[key].details) existing[key].details = v.details;
                    return;
                }
                combined.push(v);
            });
            function makeRow(item) {
                var line = $('<div class="online selector rezka-fav-row"></div>');
                if (item.poster) $('<img class="rezka-fav-cover" alt="">')
                    .attr('src', item.poster).appendTo(line);
                var body = $('<div></div>').appendTo(line);
                $('<div class="online__title"></div>').text(item.title).appendTo(body);
                var desc;
                if (item.source === 'lampa') {
                    var parts = [];
                    if (item.season) parts.push('Сезон ' + item.season);
                    if (item.episode) parts.push('Серия ' + item.episode);
                    if (item.voice) parts.push(item.voice);
                    if (item.duration && item.position && item.status !== 'completed') {
                        var mins = Math.floor(item.position / 60);
                        parts.push('Продолжить с ' + mins + ':' +
                            ('0' + (item.position % 60)).slice(-2));
                    }
                    if (item.status === 'completed') parts.push('✓ Просмотрено');
                    desc = parts.join(' · ') || 'Открывали через Lampa';
                } else {
                    desc = [item.info, item.date].filter(Boolean).join(' · ') || item.details;
                }
                $('<div class="online__quality"></div>').text(desc).appendTo(body);
                line.on('hover:enter', function () {
                    var hint = item.source === 'hdrezka' ?
                        rezkaContinueHints(item.info) : {
                            season: item.season, episode: item.episode,
                            voice: item.voice
                        };
                    openRezka({
                        title: item.title, rezka_url: item.url, rezka_poster: item.poster || '',
                        rezka_resume_season: hint.season || '',
                        rezka_resume_episode: hint.episode || '',
                        rezka_resume_translator: item.translator || '',
                        rezka_resume_voice: hint.voice || '',
                        rezka_resume_position: item.status === 'completed' ? 0 : item.position || 0
                    });
                }).appendTo(html);
            }
            if (combined.length) combined.forEach(makeRow);
            else $('<div class="rezka-fav-msg"></div>').text(
                'История пока пуста. Запусти фильм или серию через HDRezka.').appendTo(html);
            if (warning) $('<div class="rezka-fav-msg"></div>').text(warning).appendTo(html);
            scroll.append(html);
            self.activity.loader(false);
            self.activity.toggle();
        }
        this.initialize = function () {
            self.activity.loader(true);
            var remote = null, saved = null, warning = '', settled = 0;
            function done() {
                if (destroyed || ++settled !== 2) return;
                draw(remote || [], saved || [], warning);
            }
            calls.push(rezkaWatchRead(function (items) {
                saved = items; done();
            }, function (message) {
                saved = []; warning = 'Синхронизация Netlify: ' + message; done();
            }));
            calls.push(request({
                url: proxify(getDomain() + '/continue/'), dataType: 'text'
            }, function (result) {
                try {
                    var parsed = rezkaParseContinue(result);
                    remote = parsed.items;
                    if (parsed.error) warning += (warning ? '; ' : '') + parsed.error;
                } catch (e) {
                    remote = [];
                    warning += (warning ? '; ' : '') + 'Не удалось прочитать историю HDRezka';
                }
                done();
            }, function (message) {
                remote = [];
                warning += (warning ? '; ' : '') + 'История сайта: ' + (message || 'ошибка сети');
                done();
            }));
        };
    }


    /* ====================================================
     * HDRezka shelves for SURS Pro (opt-in from "Порядок полок").
     * Stable registration IDs: saved order survives app restarts.
     * No duplicate Lampa.ContentRows registration or new credentials.
     * ==================================================== */
    var rezkaShelfCache = {};
    var rezkaShelfCats = null;
    var rezkaShelfCatsAt = 0;
    var rezkaShelfSpecs = [
        { id: 'hdrezka_watchlist', title: 'HDRezka · Буду смотреть', kind: 'watchlist',
          desc: 'Из коллекции HDRezka «Буду смотреть»', def: false },
        { id: 'hdrezka_continue', title: 'HDRezka · Досмотреть', kind: 'continue',
          desc: 'История HDRezka и прогресс из Netlify', def: false },
        { id: 'hdrezka_watched', title: 'HDRezka · Просмотрено', kind: 'watched',
          desc: 'Из коллекции HDRezka «Смотрел»', def: false },
        { id: 'hdrezka_newest', title: 'HDRezka · Новинки', kind: 'newest',
          desc: 'Новые фильмы и сериалы из слайдера главной HDRezka; обновление каждые 30 минут', def: false }
    ];

    function rezkaShelfCard(entry, action) {
        var title = String(entry.title || '').trim();
        var poster = entry.poster ? rezkaPosterURL(entry.poster) : '';
        var year = String(entry.year || '').match(/\b(?:19|20)\d{2}\b/);
        var subtitle = entry.subtitle || [
            entry.season ? 'Сезон ' + entry.season : '',
            entry.episode ? 'Серия ' + entry.episode : '', entry.voice || ''
        ].filter(Boolean).join(' · ');
        return {
            source: 'custom', title: title, name: title,
            poster: poster, img: poster,
            release_date: year ? year[0] + '-01-01' : '',
            overview: subtitle,
            params: {
                createInstance: function (item) {
                        // Lampa passes the media item as the first argument.
                        // "this" would be item.params, without poster or title.
                        return Lampa.Maker.make('Card', item, function (mod) {
                            return mod.only('Card', 'Release', 'Callback');
                        });
                    },
                emit: {
                    onlyEnter: action,
                    onlyFocus: function () {
                        if (poster && Lampa.Background && Lampa.Background.change)
                            Lampa.Background.change(poster);
                    }
                }
            }
        };
    }

    function rezkaShelfWatchlistMenu(entry, movie) {
        var title = String(entry.title || '').trim();
        Lampa.Select.show({
            title: title,
            items: [
                { title: 'Смотреть на HDRezka', action: 'watch' },
                { title: 'Открыть карточку Lampa', action: 'card' },
                { title: '🔎 Найти торренты', action: 'torrents' }
            ],
            onBack: function () {
                if (Lampa.Controller && Lampa.Controller.toggle)
                    Lampa.Controller.toggle('content');
            },
            onSelect: function (selected) {
                if (selected.action === 'card') {
                    rezkaOpenLampaCard(entry);
                } else if (selected.action === 'torrents') {
                    // Native Lampa torrent results. from_search avoids requiring
                    // a TMDB card before asking the configured Jackett parser.
                    var year = String(entry.year || '').match(/\b(?:19|20)\d{2}\b/);
                    Lampa.Activity.push({
                        url: '',
                        title: 'Торренты: ' + title,
                        component: 'torrents',
                        search: title + (year ? ' ' + year[0] : ''),
                        from_search: true,
                        page: 1
                    });
                } else if (selected.action === 'watch') {
                    openRezka(movie);
                }
            }
        });
    }

    function rezkaShelfResult(spec, items, full) {
        var result = [];
        (items || []).slice(0, 24).forEach(function (entry) {
            if (!entry || !rezkaSiteURL(entry.url) || !entry.title) return;
            var movie = {
                title: entry.title,
                rezka_url: rezkaSiteURL(entry.url),
                rezka_poster: entry.poster || '',
                year: entry.year || '',
                rezka_resume_season: entry.season || '',
                rezka_resume_episode: entry.episode || '',
                rezka_resume_translator: entry.translator || '',
                rezka_resume_voice: entry.voice || '',
                rezka_resume_position: entry.status === 'completed' ? 0 :
                    Number(entry.position) || 0
            };
            result.push(rezkaShelfCard(entry, function () {
                // Watchlist opens the same source choice as Favorites, plus
                // direct torrent results. Continue/Watched keep their shortcut.
                if (spec.kind === 'watchlist' || spec.kind === 'newest')
                    rezkaShelfWatchlistMenu(entry, movie);
                else openRezka(movie);
            }));
        });
        return { results: result, title: spec.title,
            // Lampa's native line module displays "Ещё" on total_pages > 1.
            // onlyMore takes priority over the default TMDB category handler.
            total_pages: result.length ? 2 : 1,
            params: {
                items: { view: 20, mapping: 'line' },
                emit: { onlyMore: full }
            } };
    }

    function rezkaShelfFindCategory(cats, kind) {
        var re = kind === 'watched' ?
            /смотрел|просмотрен|уже смотрел/i :
            /буду\s*смотреть|хочу\s*посмотреть|смотреть\s*позже|планирую/i;
        for (var i = 0; i < cats.length; i++) {
            if (re.test(cats[i].name || '')) return cats[i].id;
        }
        return '';
    }

    function rezkaShelfFavorites(kind, done) {
        function loadWithCategories(cats) {
            var cat = rezkaShelfFindCategory(cats, kind);
            if (!cat) { done([]); return; }
            rezkaFetchFavorites('/favorites/' + cat + '/', function (error, html) {
                if (error) { done([]); return; }
                var parsed = rezkaParseFavorites(html, 1);
                done(parsed.error ? [] : parsed.items);
            });
        }
        if (rezkaShelfCats && Date.now() - rezkaShelfCatsAt < 600000) {
            loadWithCategories(rezkaShelfCats); return;
        }
        rezkaFetchFavorites('/favorites/', function (error, html) {
            if (error) { done([]); return; }
            var parsed = rezkaParseFavorites(html, 1);
            if (parsed.error) { done([]); return; }
            rezkaShelfCats = parsed.cats;
            rezkaShelfCatsAt = Date.now();
            loadWithCategories(parsed.cats);
        });
    }

    // Home page's own newest carousel, not the site's general movie catalog.
    // The selector follows HDRezka's b-newest_slider__list markup.
    function rezkaParseNewest(html) {
        var out = { items: [], error: '' };
        var doc;
        try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); }
        catch (e) { out.error = 'Не удалось прочитать HTML новинок'; return out; }
        if (doc.querySelector('#challenge-form, .cf-challenge') ||
            /just a moment|checking your browser|attention required/i.test(doc.title || '')) {
            out.error = 'Сайт ограничил доступ к новинкам'; return out;
        }
        var cards = doc.querySelectorAll('.b-newest_slider__list .b-content__inline_item');
        if (!cards.length) {
            // A hidden sign-in modal can exist on a valid homepage. Treat it
            // as a login gateway only if the real newest slider is missing.
            var needsLogin = doc.querySelector('form[action*="login"] input[type="password"], form[action*="login"] input[name="login_password"]') ||
                /<title[^>]*>\s*(?:Вход|Login|Sign in)\s*<\/title>/i.test(String(html || ''));
            out.error = needsLogin ? 'Главная HDRezka показывает форму входа' :
                'На главной HDRezka не найден слайдер новинок';
            return out;
        }
        var used = {};
        for (var i = 0; i < cards.length; i++) {
            var card = cards[i];
            var link = card.querySelector('.b-content__inline_item-link a[href]');
            if (!link) continue;
            var url = rezkaSiteURL(link.getAttribute('href'));
            if (!url) continue;
            var pathname = new URL(url).pathname;
            if (!/^\/(?:films|series|cartoons|animation|anime|documentary|shows|tv-series)\//i.test(pathname) ||
                used[pathname]) continue;
            var title = (link.getAttribute('title') || link.textContent || '').trim();
            if (!title) continue;
            used[pathname] = true;
            var image = card.querySelector('.b-content__inline_item-cover img');
            var meta = card.querySelector('.b-content__inline_item-link div');
            var year = (meta && meta.textContent || '').match(/\b(?:19|20)\d{2}\b/);
            var badge = card.querySelector('.b-newest_series, .b-content__inline_item-cover .series, .b-content__inline_item-cover .num');
            var episode = (badge && badge.textContent || '').replace(/\s+/g, ' ').trim();
            out.items.push({
                title: title, year: year ? year[0] : '', url: url,
                poster: image ? rezkaPosterURL(image.getAttribute('data-src') ||
                    image.getAttribute('data-original') ||
                    image.getAttribute('src')) : '',
                subtitle: /(?:сезон|серия)/i.test(episode) ? episode.slice(0, 90) : ''
            });
        }
        if (!out.items.length) out.error = 'Новинки найдены, но карточки не распознаны';
        return out;
    }

    var rezkaNewestError = '';
    function rezkaShelfNewest(done) {
        rezkaFetchFavorites('/', function (error, html) {
            if (error) {
                rezkaNewestError = /403|Route not allowed|Path not allowed/i.test(String(error)) ?
                    'Шлюз Netlify пока не разрешает загрузку главной HDRezka' : String(error);
                done([]);
                return;
            }
            var parsed = rezkaParseNewest(html);
            rezkaNewestError = parsed.error || '';
            done(parsed.items);
        });
    }

    function rezkaShelfContinue(done) {
        var remote = null, local = null, settled = 0;
        function finish() {
            if (++settled < 2) return;
            var items = [], seen = {};
            (local || []).forEach(function (entry) {
                var url = entry && rezkaSiteURL(entry.url);
                if (!url || !entry.title) return;
                var key = new URL(url).pathname;
                if (seen[key]) return;
                seen[key] = true;
                items.push({
                    title: entry.title, url: url, poster: entry.poster,
                    season: entry.season, episode: entry.episode,
                    translator: entry.translator, voice: entry.voice,
                    position: entry.position, status: entry.status,
                    subtitle: [entry.season ? 'Сезон ' + entry.season : '',
                        entry.episode ? 'Серия ' + entry.episode : '',
                        entry.voice || ''].filter(Boolean).join(' · ')
                });
            });
            (remote || []).forEach(function (entry) {
                var url = entry && rezkaSiteURL(entry.url);
                if (!url || !entry.title) return;
                var key = new URL(url).pathname;
                if (seen[key]) {
                    for (var i = 0; i < items.length; i++) {
                        if (new URL(items[i].url).pathname === key) {
                            if (!items[i].poster) items[i].poster = entry.poster;
                            break;
                        }
                    }
                    return;
                }
                seen[key] = true;
                var hint = rezkaContinueHints(entry.info || '');
                items.push({
                    title: entry.title, url: url, poster: entry.poster,
                    season: hint.season, episode: hint.episode, voice: hint.voice,
                    subtitle: entry.info || entry.date || ''
                });
            });
            done(items);
        }
        rezkaWatchRead(function (items) { local = items; finish(); },
            function () { local = []; finish(); });
        rezkaFetchFavorites('/continue/', function (error, html) {
            if (error) remote = [];
            else {
                try { remote = rezkaParseContinue(html).items; }
                catch (ignore) { remote = []; }
            }
            finish();
        });
    }

    function rezkaShelfLoad(spec, callback) {
        var key = getDomain() + '|' + getBridge() + '|' + spec.id;
        var cached = rezkaShelfCache[key];
        var ttl = spec.kind === 'continue' ? 45000 :
            spec.kind === 'newest' ? (cached && cached.items.length ? 1800000 : 45000) : 180000;
        if (cached && Date.now() - cached.at < ttl) {
            callback(rezkaShelfResult(spec, cached.items, function () {
                if (spec.kind === 'continue') rezkaContinueOpen();
                else if (spec.kind === 'newest') rezkaNewestOpen();
                else rezkaFavoritesOpen(rezkaShelfFindCategory(rezkaShelfCats || [],
                    spec.kind), 1);
            }));
            return;
        }
        function complete(items) {
            rezkaShelfCache[key] = { at: Date.now(), items: items || [] };
            callback(rezkaShelfResult(spec, items, function () {
                if (spec.kind === 'continue') rezkaContinueOpen();
                else if (spec.kind === 'newest') rezkaNewestOpen();
                else rezkaFavoritesOpen(rezkaShelfFindCategory(rezkaShelfCats || [],
                    spec.kind), 1);
            }));
        }
        if (spec.kind === 'continue') rezkaShelfContinue(complete);
        else if (spec.kind === 'newest') rezkaShelfNewest(complete);
        else rezkaShelfFavorites(spec.kind, complete);
    }

    function rezkaShelvesRegister() {
        window.SURS_EXTERNAL_SHELVES = window.SURS_EXTERNAL_SHELVES || {};
        rezkaShelfSpecs.forEach(function (spec) {
            var definition = {
                id: spec.id, title: spec.title, desc: spec.desc,
                cat: 'plugin', def: false,
                // SURS Pro calls this on a selected, enabled shelf.
                loader: function (callback) { rezkaShelfLoad(spec, callback); }
            };
            // Register through SURS when loaded, or pre-populate its shared
            // registry when HDRezka loads first. Do not auto-enable a row.
            if (typeof window.surs_register_shelf === 'function')
                window.surs_register_shelf(definition);
            else window.SURS_EXTERNAL_SHELVES[spec.id] = definition;
        });
    }

    function rezkaNewestOpen() {
        Lampa.Activity.push({
            url: '', title: 'Новинки HDRezka', component: 'rezka_newest', page: 1
        });
    }

    function rezkaNewestComponent(object) {
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        object.params = object.params || {};
        object.params.noinfo = true;
        var explorer = new Lampa.Explorer(object);
        var html = $('<div class="rezka-fav-page"></div>');
        var initialized = false, destroyed = false, self = this;

        this.create = function () {
            scroll.minus();
            explorer.appendFiles(scroll.render());
            return this.render();
        };
        this.render = function () { return explorer.render(); };
        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;
            if (!initialized) {
                initialized = true;
                try { this.initialize(); }
                catch (e) { showError('Ошибка открытия новинок: ' + (e.message || e)); }
            }
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), explorer.render());
                    Lampa.Controller.collectionFocus(false, scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                left: function () { Lampa.Controller.toggle('menu'); },
                right: function () { Navigator.move('right'); },
                back: this.back
            });
            Lampa.Controller.toggle('content');
        };
        this.pause = function () {};
        this.stop = function () {};
        this.back = function () { Lampa.Activity.backward(); };
        this.destroy = function () {
            destroyed = true;
            scroll.destroy();
            explorer.destroy();
            html.remove();
        };
        function finish() {
            if (destroyed) return;
            scroll.append(html);
            self.activity.loader(false);
            self.activity.toggle();
        }
        function showError(message) {
            $('<div class="rezka-fav-msg"></div>').text(message).appendTo(html);
            finish();
        }
        this.initialize = function () {
            self.activity.loader(true);
            var spec = rezkaShelfSpecs.filter(function (s) { return s.kind === 'newest'; })[0];
            rezkaShelfLoad(spec, function () {
                if (destroyed) return;
                var cache = rezkaShelfCache[getDomain() + '|' + getBridge() + '|' + spec.id];
                var items = cache ? cache.items : [];
                if (!items.length) {
                    showError(rezkaNewestError || 'На главной пока нет новинок HDRezka');
                    return;
                }
                var grid = $('<div class="rezka-fav-grid"></div>').appendTo(html);
                items.slice(0, 50).forEach(function (entry) {
                    if (!entry.title || !rezkaSiteURL(entry.url)) return;
                    var card = $('<div class="card selector layer--visible layer--render rezka-fav-card"></div>');
                    var view = $('<div class="card__view"></div>').appendTo(card);
                    if (entry.poster) {
                        $('<img class="card__img" alt="">').attr('src', entry.poster).appendTo(view);
                    } else {
                        $('<div class="rezka-fav-no-poster"></div>')
                            .text('Нет постера').appendTo(view);
                    }
                    $('<div class="card__title"></div>').text(entry.title).appendTo(card);
                    if (entry.year) $('<div class="card__age"></div>').text(entry.year).appendTo(card);
                    if (entry.subtitle) $('<div class="card__age"></div>')
                        .text(entry.subtitle).appendTo(card);
                    card.on('hover:enter', function () {
                        rezkaShelfWatchlistMenu(entry, {
                            title: entry.title, year: entry.year,
                            rezka_url: entry.url, rezka_poster: entry.poster
                        });
                    }).appendTo(grid);
                });
                finish();
            });
        };
    }

    function rezkaFavoritesRegister() {
        Lampa.Component.add('rezka_favorites', rezkaFavoritesComponent);
        Lampa.Component.add('rezka_continue', rezkaContinueComponent);
        Lampa.Component.add('rezka_newest', rezkaNewestComponent);
        if (!document.getElementById('rezka-fav-style')) {
            var style = document.createElement('style');
            style.id = 'rezka-fav-style';
            style.textContent = '.rezka-fav-page{padding:.5em 0}' +
                '.rezka-fav-row{display:flex;align-items:center;gap:1em;min-height:4em}' +
                '.rezka-fav-cover{width:3.2em;height:4.7em;object-fit:cover;border-radius:.25em}' +
                '.rezka-fav-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(11em,1fr));gap:1.4em 1em;align-items:start;padding:.5em .5em 1.5em}' +
                '.rezka-fav-grid .rezka-fav-card{width:100%;min-width:0;margin:0;padding:0;box-sizing:border-box;cursor:pointer}' +
                '.rezka-fav-grid .card__view{margin-bottom:.7em}' +
                '.rezka-fav-grid .card__img{object-fit:cover}' +
                '.rezka-fav-grid .card__title{overflow-wrap:anywhere}' +
                '.rezka-fav-grid .rezka-fav-card.focus .card__view{outline:.18em solid currentColor;outline-offset:.12em;border-radius:1em}' +
                '.rezka-fav-no-poster{position:absolute;inset:0;border-radius:1em;display:flex;align-items:center;justify-content:center;text-align:center;padding:1em;background:rgba(127,127,127,.18);color:rgba(255,255,255,.65)}' +
                '@media(max-width:600px){.rezka-fav-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:1em .7em;padding:.4em .25em 1em}}' +
                '.rezka-fav-msg{padding:1em;opacity:.8}';
            document.head.appendChild(style);
        }
        rezkaNavRegister();
    }


    // Register alongside standard Lampa menu items, so the native menu
    // editor can reorder/show/hide each HDRezka destination independently.
    // Channel controls mirror the editor's menu_hide state; do not create
    // a second, conflicting visibility source.
    var rezkaNavItems = [
        { key: 'favorites', title: 'HD: Избр.', legacyTitle: 'Избранное HDRezka', previousTitles: ['HD: Избранное'], settingsTitle: 'Избранное', defaultShow: true,
          open: function () { rezkaFavoritesOpen('', 1); },
          icon: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>' },
        { key: 'watchlist', title: 'HD: В планах', legacyTitle: 'Буду смотреть HDRezka', settingsTitle: 'Буду смотреть', defaultShow: false,
          open: function () { rezkaNavOpenCollection('watchlist'); },
          icon: '<path d="M3 5h18v14H3zM8 2v6M16 2v6"/>' },
        { key: 'watched', title: 'HD: Просмотрено', legacyTitle: 'Просмотрено HDRezka', settingsTitle: 'Просмотрено', defaultShow: false,
          open: function () { rezkaNavOpenCollection('watched'); },
          icon: '<path d="M4 12l5 5L20 6"/><path d="M3 3h18v18H3z"/>' },
        { key: 'continue', title: 'HD: Продолж.', legacyTitle: 'Досмотреть HDRezka', previousTitles: ['HD: Досмотреть'], settingsTitle: 'Досмотреть', defaultShow: true,
          open: rezkaContinueOpen,
          icon: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>' +
                '<path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>' },
        { key: 'newest', title: 'HD: Новинки', legacyTitle: 'Новинки HDRezka', settingsTitle: 'Новинки', defaultShow: false,
          open: rezkaNewestOpen,
          icon: '<path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/>' }
    ];
    var rezkaNavButtons = {};

    // Lampa stores sidebar visibility and order by the displayed text,
    // not by a stable button ID. Migrate both lists before adding buttons.
    function rezkaNavMigrateSavedTitles() {
        ['menu_hide', 'menu_sort'].forEach(function (key) {
            var saved = Lampa.Storage.get(key, '[]');
            if (!Array.isArray(saved) || !saved.length) return;
            var changed = false;
            var updated = [];
            saved.forEach(function (oldName) {
                var name = oldName;
                rezkaNavItems.forEach(function (item) {
                    if (oldName === item.legacyTitle ||
                        (item.previousTitles && item.previousTitles.indexOf(oldName) !== -1))
                        name = item.title;
                });
                if (name !== oldName || updated.indexOf(name) !== -1) changed = true;
                if (updated.indexOf(name) === -1) updated.push(name);
            });
            if (changed) Lampa.Storage.set(key, updated);
        });
    }

    // Keep native Lampa typography and allow glyphs to extend vertically.
    // Clip only the horizontal axis: overflow:hidden cut off text descenders on iOS.
    function rezkaNavStyle() {
        if (typeof document === 'undefined' || !document.head ||
            document.getElementById('rezka-nav-style')) return;
        var style = document.createElement('style');
        style.id = 'rezka-nav-style';
        style.textContent =
            '.menu .menu__item.rezka-nav-item .menu__text{' +
            'min-width:0;max-width:100%;flex:1 1 auto;white-space:nowrap;' +
            'overflow:visible;overflow-x:clip;overflow-y:visible;text-overflow:ellipsis;}';
        document.head.appendChild(style);
    }

    function rezkaNavHidden() {
        var list = Lampa.Storage.get('menu_hide', '[]');
        return Array.isArray(list) ? list.slice() : [];
    }

    function rezkaNavOpenCollection(kind) {
        var cached = rezkaShelfCats || [];
        var catId = rezkaShelfFindCategory(cached, kind);
        if (catId) { rezkaFavoritesOpen(catId, 1); return; }
        // Categories are account-specific; discover the ID before opening.
        rezkaFetchFavorites('/favorites/', function (error, html) {
            if (error) {
                if (Lampa.Noty) Lampa.Noty.show('HDRezka: ' + error);
                return;
            }
            var parsed = rezkaParseFavorites(html, 1);
            if (parsed.error) {
                if (Lampa.Noty) Lampa.Noty.show('HDRezka: ' + parsed.error);
                return;
            }
            rezkaShelfCats = parsed.cats;
            rezkaShelfCatsAt = Date.now();
            catId = rezkaShelfFindCategory(parsed.cats, kind);
            if (catId) rezkaFavoritesOpen(catId, 1);
            else if (Lampa.Noty) Lampa.Noty.show('HDRezka: коллекция не найдена');
        });
    }

    function rezkaNavSetVisible(item, visible) {
        var hidden = rezkaNavHidden();
        var pos = hidden.indexOf(item.title);
        if (visible && pos !== -1) hidden.splice(pos, 1);
        if (!visible && pos === -1) hidden.push(item.title);
        Lampa.Storage.set('menu_hide', hidden);
        if (rezkaNavButtons[item.key] && rezkaNavButtons[item.key].toggleClass) {
            rezkaNavButtons[item.key].toggleClass('hidden', !visible);
        }
    }

    function rezkaNavRegister() {
        if (!Lampa.Menu || !Lampa.Menu.addButton) return;
        rezkaNavMigrateSavedTitles();
        rezkaNavStyle();
        var hidden = rezkaNavHidden();
        // Existing menu editor choices are not overwritten by upgrades.
        if (!Lampa.Storage.get('hdrezka_nav_defaults_v1', false)) {
            rezkaNavItems.forEach(function (item) {
                if (!item.defaultShow && hidden.indexOf(item.title) === -1)
                    hidden.push(item.title);
            });
            Lampa.Storage.set('menu_hide', hidden);
            Lampa.Storage.set('hdrezka_nav_defaults_v1', true);
        }
        rezkaNavItems.forEach(function (item) {
            if (rezkaNavButtons[item.key]) return;
            try {
                var icon = '<svg width="24" height="24" viewBox="0 0 24 24" ' +
                    'fill="none" stroke="currentColor" stroke-width="2" ' +
                    'stroke-linecap="round" stroke-linejoin="round">' +
                    item.icon + '</svg>';
                var button = Lampa.Menu.addButton(icon, item.title, item.open);
                if (button && button.addClass) button.addClass('rezka-nav-item');
                rezkaNavButtons[item.key] = button || null;
                if (button && button.toggleClass)
                    button.toggleClass('hidden', rezkaNavHidden().indexOf(item.title) !== -1);
            } catch (error) {
                console.log('REZKA', 'menu register:', item.key, error.message);
            }
        });
    }

    function rezkaChannelsSettingsRegister() {
        if (!Lampa.SettingsApi || !Lampa.SettingsApi.addParam) return;
        var target = 'rezka';
        // Different Lampa builds expose "Каналы" as an API component or
        // as a static settings-main folder. Use it when present.
        if (Lampa.SettingsApi.getComponent &&
            Lampa.SettingsApi.getComponent('channels')) target = 'channels';
        else if (Lampa.Template && Lampa.Template.get) {
            try {
                var root = Lampa.Template.get('settings_main');
                if (root && root.find) {
                    if (root.find('[data-component="channels"]').length) {
                        target = 'channels';
                    } else {
                        // Some Lampa distributions use another component ID for
                        // the same visible "Каналы" section.
                        var folders = root.find('.settings-folder[data-component]');
                        if (folders && folders.each) folders.each(function () {
                            if (target !== 'rezka') return;
                            var folder = $(this);
                            var caption = folder.find('.settings-folder__name').text();
                            if (/^\s*Каналы\s*$/i.test(caption || ''))
                                target = folder.attr('data-component') || 'rezka';
                        });
                    }
                }
            } catch (ignore) {}
        }
        Lampa.SettingsApi.addParam({
            component: target,
            param: { name: 'hdrezka_channels_header', type: 'title' },
            field: { name: 'HDRezka · Разделы бокового меню' }
        });
        rezkaNavItems.forEach(function (item) {
            var field = 'hdrezka_nav_' + item.key;
            var enabled = rezkaNavHidden().indexOf(item.title) === -1;
            Lampa.Storage.set(field, enabled, true);
            Lampa.SettingsApi.addParam({
                component: target,
                param: { name: field, type: 'trigger', default: item.defaultShow },
                field: { name: 'HDRezka: ' + item.settingsTitle,
                    description: 'Показывать этот раздел в боковом меню Lampa' },
                onChange: function (value) {
                    rezkaNavSetVisible(item, value === true || value === 'true');
                }
            });
        });
        // The native menu editor writes menu_hide. Keep settings in sync
        // after a sidebar edit; no polling or hidden extra state.
        if (Lampa.Storage.listener && Lampa.Storage.listener.follow) {
            Lampa.Storage.listener.follow('change', function (event) {
                if (!event || event.name !== 'menu_hide') return;
                var hidden = rezkaNavHidden();
                rezkaNavItems.forEach(function (item) {
                    Lampa.Storage.set('hdrezka_nav_' + item.key,
                        hidden.indexOf(item.title) === -1, true);
                });
            });
        }
    }

    /* ====================================================
     *  Settings panel: domain / login / password / login
     * ==================================================== */
    function statusLabel() {
        var s = Lampa.Storage.get(STORAGE.status) || 'guest';
        if (s === 'logged') return '🟢 Вы вошли в аккаунт';
        if (s.indexOf('error:') === 0) return '🔴 Ошибка: ' + s.substring(6);
        return '⚪ Не авторизованы';
    }

    function rezkaAddButtonSettings() {
        [
            { key: STORAGE.cardButton,
              title: 'Кнопка HDRezka на карточке',
              description: 'Красная кнопка после штатной кнопки «Смотреть»' },
            { key: STORAGE.sourceButton,
              title: 'HDRezka в меню «Источник»',
              description: 'Отдельный пункт после «Продолжить»' }
        ].forEach(function (item) {
            Lampa.SettingsApi.addParam({
                component: 'rezka',
                param: { name: item.key, type: 'trigger', default: true },
                field: { name: item.title, description: item.description },
                onChange: function (enabled) {
                    Lampa.Storage.set(item.key, enabled === true || enabled === 'true');
                    rezkaApplyButtonVisibility(item.key);
                }
            });
        });
    }

    var cubPreflightCore=(function(){
        /* CUB_PREFLIGHT_BEGIN */
// Pure read-only planning helpers. A unique search result is never a verified mapping.
function normTitle(x) {
    return typeof x === 'string' ? x.toLowerCase().replace(/ё/g,'е').replace(/[\s.,:;!?«»“”"'()\[\]{}\-_–—]+/g,'').trim() : '';
}
function mediaIdentity(item,domain) {
    if(!item||typeof item.title!=='string'||!item.title.trim()||item.title.length>200)return null;
    try {
        var url=new URL(item.url,domain),root=new URL(domain);
        if(!/^https?:$/.test(url.protocol)||url.origin!==root.origin||url.username||url.password)return null;
        var match=url.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/[^?#]+\.html\/?$/i);
        if(!match)return null;
        var kind=match[1].toLowerCase(),year=String(item.year||'');
        return {key:url.pathname.replace(/\/$/,''),title:item.title.trim(),year:/^(19|20)\d{2}$/.test(year)?year:'',
            kind:kind==='films'?'movie':kind==='series'||kind==='tv-series'?'tv':''};
    }catch(ignore){return null;}
}
function parseCubDump(raw) {
    var shape={input:raw===null?'null':Array.isArray(raw)?'array':typeof raw};
    function fail(reason){return {ok:false,reason:reason,shape:shape};}
    function type(v){return v===null?'null':Array.isArray(v)?'array':typeof v;}
    try {
        if(typeof raw==='string'){
            shape.length=raw.length;
            if(raw.length>4000000)return fail('dump_too_large');
            try{raw=JSON.parse(raw.replace(/^\uFEFF/,''));}catch(ignore){return fail('invalid_json');}
        }
        shape.root=type(raw);
        if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('invalid_root');
        // Report only allowlisted field presence/types, never raw values or dynamic keys.
        shape.bookmarks=type(raw.bookmarks);
        shape.version=type(raw.version);
        shape.data=type(raw.data);
        shape.results=type(raw.results);
        shape.success=type(raw.success);
        shape.secuses=type(raw.secuses);
        if(!Array.isArray(raw.bookmarks))return fail('bookmarks_not_array');
        shape.count=raw.bookmarks.length;
        if(raw.secuses===false||raw.success===false)return fail('server_rejected');
        if(raw.bookmarks.length>10000)return fail('too_many_bookmarks');
        var version=raw.version;
        if(typeof version==='string'&&/^(0|[1-9]\d{0,15})$/.test(version))version=Number(version);
        if(!Number.isSafeInteger(version)||version<0)return fail('invalid_version');
        var entries=[],invalid=0,opaque=0,opaqueAliases=[];
        for(var i=0;i<raw.bookmarks.length;i++){
            var row=raw.bookmarks[i];
            if(!row||typeof row.type!=='string'||!row.type||!(/^[1-9]\d{0,11}$/.test(String(row.card_id)))||
                (typeof row.card_id!=='string'&&typeof row.card_id!=='number')){
                // The native CUB client also accepts non-TMDB identities. Do not
                // interpret them as missing records, or discard the whole diagnostic.
                if(row&&typeof row.type==='string'&&row.type&&typeof row.card_id==='string'&&
                    row.card_id.length>0&&row.card_id.length<=256){
                    opaque++;
                    // Native Favorite/Bookmarks comparisons can coerce numeric aliases.
                    // Also fence an embedded numeric card.id if present.
                    var data=row.data;
                    if(typeof data==='string'){try{data=JSON.parse(data);}catch(ignore){data=null;}}
                    [row.card_id,data&&data.id].forEach(function(value){
                        if((typeof value==='number'||typeof value==='string')&&String(value).trim()){
                            var n=Number(value);
                            if(Number.isSafeInteger(n)&&n>0&&n<=999999999999)opaqueAliases.push(String(n));
                        }
                    });
                }else invalid++;
                if(!shape.row){
                    shape.row=type(row);
                    shape.rowType=type(row&&row.type);
                    shape.rowCardId=type(row&&row.card_id);
                    shape.rowData=type(row&&row.data);
                }
                continue;
            }
            var card=row.data;
            if(typeof card==='string'){try{card=JSON.parse(card);}catch(ignore){card=null;}}
            var kind=card&&card.original_name&&!card.original_title?'tv':
                card&&card.original_title&&!card.original_name?'movie':'';
            var valid=card&&String(card.id)===String(row.card_id)&&
                (card.source==='tmdb'||card.source==='cub');
            entries.push({type:row.type,id:String(row.card_id),kind:valid?kind:''});
        }
        shape.invalid=invalid;shape.opaque=opaque;
        if(invalid||opaque)return {ok:false,partial:true,reason:invalid?'invalid_bookmark':'opaque_card_id',
            version:version,entries:entries,opaqueAliases:opaqueAliases,shape:shape};
        return {ok:true,version:version,entries:entries,shape:shape};
    }catch(ignore){return fail('invalid_dump');}
}
function inspectCandidate(item,answer,dump,group) {
    if(!item||!item.kind||!item.year||!normTitle(item.title))return {status:'missing_identity'};
    if(!dump||(!dump.ok&&!dump.partial)||!Array.isArray(dump.entries)||['book','history'].indexOf(group)<0)return {status:'cub_unverified'};
    if(!answer||!answer[item.kind]||!Array.isArray(answer[item.kind].results))return {status:'search_unavailable'};
    var source=answer[item.kind],candidates=[],seen=Object.create(null),wanted=normTitle(item.title);
    if(Number(source.total_pages)>1)return {status:'search_partial'};
    for(var i=0;i<source.results.length;i++){
        var c=source.results[i];
        if(!c||!(/^[1-9]\d{0,11}$/.test(String(c.id)))||
            (c.source&&c.source!=='tmdb')||(c.media_type&&c.media_type!==item.kind))continue;
        var isTV=item.kind==='tv';
        var year=String(isTV?c.first_air_date||'':c.release_date||'').slice(0,4);
        var names=isTV?[c.name,c.original_name]:[c.title,c.original_title];
        if(year!==item.year||!names.some(function(n){return normTitle(n)===wanted;}))continue;
        var id=String(c.id);
        if(!seen[id]){seen[id]=true;candidates.push({id:id,kind:item.kind});}
    }
    if(!candidates.length)return {status:'no_exact_candidate'};
    if(candidates.length!==1)return {status:'ambiguous'};
    var match=candidates[0],existing=dump.entries.filter(function(e){return e.id===match.id;});
    if((dump.opaqueAliases||[]).indexOf(match.id)>=0||existing.some(function(e){return e.kind!==match.kind;}))return {status:'id_conflict',id:match.id};
    if(existing.some(function(e){return e.type===group;}))return {status:'already_present',id:match.id};
    return {status:dump.partial?'review_required_partial':'review_required',id:match.id};
}
function sampleItems(rows,domain,limit) {
    var seen=Object.create(null),items=[],invalid=0,duplicates=0,skipped=0;
    (Array.isArray(rows)?rows:[]).forEach(function(row){
        var item=mediaIdentity(row,domain);
        if(!item){invalid++;return;}
        if(seen[item.key]){duplicates++;return;}
        seen[item.key]=true;
        if(items.length>=limit){skipped++;return;}
        items.push(item);
    });
    return {items:items,invalid:invalid,duplicates:duplicates,skipped:skipped};
}

// Target-specific guard for ONE explicitly approved manual add. This does
// not make a mixed dump globally authoritative or enable bulk writes.
function targetState(raw,card,group){
    var d=parseCubDump(raw);
    if((!d.ok&&!d.partial)||!d.shape||d.shape.invalid||
        !card||!['book','history'].includes(group)||
        !/^[1-9]\d{0,11}$/.test(String(card.id))||card.source!=='tmdb')
        return {status:'blocked'};
    var kind=card.original_name&&!card.original_title?'tv':
        card.original_title&&!card.original_name?'movie':'';
    if(!kind)return {status:'blocked'};
    var id=String(card.id),matches=0;
    try{
        if(typeof raw==='string')raw=JSON.parse(raw.replace(/^\uFEFF/,''));
        function numericAlias(x){
            if((typeof x!=='string'&&typeof x!=='number')||!String(x).trim())return '';
            var n=Number(x);return Number.isSafeInteger(n)&&n>0?String(n):'';
        }
        for(var i=0;i<raw.bookmarks.length;i++){
            var row=raw.bookmarks[i],data=row.data;
            if(typeof data==='string'){try{data=JSON.parse(data);}catch(ignore){data=null;}}
            var rowId=String(row.card_id);
            var rowAlias=numericAlias(row.card_id),embedded=numericAlias(data&&data.id);
            if(rowId!==id&&rowAlias!==id&&embedded!==id){
                // An unrelated nonnumeric ID is not a numeric collision, but
                // require inspectable embedded identity before manual writes.
                if(!/^[1-9]\d{0,11}$/.test(rowId)&&(!data||
                    !['string','number'].includes(typeof data.id)||!String(data.id).trim()))
                    return {status:'opaque_unresolved'};
                continue;
            }
            if(rowId!==id||!data||String(data.id)!==id||
                (data.source!=='tmdb'&&data.source!=='cub'))return {status:'conflict'};
            var other=data.original_name&&!data.original_title?'tv':
                data.original_title&&!data.original_name?'movie':'';
            if(other!==kind)return {status:'conflict'};
            if(row.type===group)matches++;
        }
        return {status:matches>1?'conflict':matches===1?'present':'absent',version:d.version,count:d.shape.count};
    }catch(ignore){return {status:'blocked'};}
}
function candidateCard(item,answer,status){
    if(!item||!answer||!status||!['review_required','review_required_partial'].includes(status.status))return null;
    var list=answer[item.kind]&&answer[item.kind].results;
    if(!Array.isArray(list))return null;
    var matches=list.filter(function(c){return c&&String(c.id)===status.id;});
    if(matches.length!==1)return null;
    var c=matches[0],tv=item.kind==='tv';
    var title=tv?c.name:c.title,original=tv?c.original_name:c.original_title;
    var date=tv?c.first_air_date:c.release_date;
    if(typeof title!=='string'||!title.trim()||title.length>250||
        typeof original!=='string'||!original.trim()||original.length>250||
        typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    var out={id:Number(status.id),source:'tmdb'};
    out[tv?'name':'title']=title;
    out[tv?'original_name':'original_title']=original;
    out[tv?'first_air_date':'release_date']=date;
    ['poster_path','backdrop_path'].forEach(function(k){
        if(typeof c[k]==='string'&&/^\/[a-zA-Z0-9._-]{1,200}$/.test(c[k]))out[k]=c[k];
    });
    if(typeof c.overview==='string'&&c.overview.length<=5000)out.overview=c.overview;
    if(Array.isArray(c.genre_ids)&&c.genre_ids.length<=30&&c.genre_ids.every(function(n){return Number.isInteger(n)&&n>0;}))out.genre_ids=c.genre_ids.slice();
    ['vote_average','vote_count','popularity'].forEach(function(k){if(typeof c[k]==='number'&&Number.isFinite(c[k])&&c[k]>=0)out[k]=c[k];});
    return out;
}
        /* CUB_PREFLIGHT_END */
        return {mediaIdentity:mediaIdentity,parseCubDump:parseCubDump,inspectCandidate:inspectCandidate,sampleItems:sampleItems,targetState:targetState,candidateCard:candidateCard};
    })();

    // Explicit, bounded preflight. No Favorite.add, Timeline.update, server
    // mutation, persistent queue, or automatic startup work.
    var cubPreflightBusy=false;
    function cubPreflightContext(){
        var account=Lampa.Account,permit=account&&account.Permit;
        var profile=permit&&permit.profile;
        if(!permit||!permit.sync||!permit.token||!profile||profile.id==null||
            !account.Api||typeof account.Api.load!=='function')return null;
        return {token:permit.token,profile:String(profile.id),domain:getDomain(),
            bridge:getBridge(),bridgeToken:getBridgeToken(),login:String(Lampa.Storage.get(STORAGE.login,'')||''),
            cookie:getCookie(),status:String(Lampa.Storage.get(STORAGE.status,'')||'')};
    }
    function cubPreflightSame(a){
        var b=cubPreflightContext();
        return !!b&&Object.keys(a).every(function(k){return a[k]===b[k];});
    }
    var cubDeliveryBusy=false;
    function cubDeliverOne(ctx,choice){
        if(cubDeliveryBusy||cubPreflightBusy||!cubPreflightSame(ctx))return Lampa.Noty.show('CUB: контекст изменился или операция уже выполняется');
        if(!choice||!choice.card||!['book','history'].includes(choice.group))return;
        cubDeliveryBusy=true;
        var card=choice.card,group=choice.group,finished=false,attempted=false,before=null;
        var api=Lampa.Account.Api;
        function done(message,after){
            if(finished)return;
            finished=true;cubDeliveryBusy=false;clearTimeout(deadline);
            var same=cubPreflightSame(ctx);
            var items=[{title:same?message:'Контекст изменился. Проверка остановлена; возможную запись проверяйте в исходном профиле.'},
                {title:'Карточка: '+(card.name||card.title)+' · TMDB '+card.id},
                {title:group==='book'?'Группа: Закладки':'Группа: История (закладка, не подробный журнал)'},
                {title:'Попыток записи: '+(attempted?1:0)}];
            if(same&&before&&after)items.push({title:'Записей CUB до / после: '+before.count+' / '+after.count});
            Lampa.Select.show({title:'HDRezka → CUB: доставка',items:items,onSelect:function(){}});
        }
        var deadline=setTimeout(function(){done(attempted?'Доставка не подтверждена. Повторная отправка заблокирована.':'Проверка не завершена. Записи не было.');},35000);
        function guard(){if(finished)return false;if(!cubPreflightSame(ctx)){done('Контекст изменился');return false;}return true;}
        function dump(cb){
            try{api.load('bookmarks/dump',{dataType:'text'}).then(function(raw){
                if(guard())cb(cubPreflightCore.targetState(raw,card,group));
            }).catch(function(){if(guard())done(attempted?'Ответ записи неизвестен: чтение CUB не удалось. Повтор не выполняется.':'Не удалось проверить CUB; записи не было.');});}
            catch(ignore){done('Интерфейс CUB недоступен');}
        }
        function readback(){
            if(!guard())return;
            dump(function(after){
                if(after.status==='present'&&after.version>=before.version){
                    done('Доставка подтверждена свежим списком CUB',after);
                    // Native cache refresh is optional; the server readback is the receipt.
                    if(cubPreflightSame(ctx)&&Lampa.Account.Bookmarks&&typeof Lampa.Account.Bookmarks.update==='function')
                        try{Lampa.Account.Bookmarks.update();}catch(ignore){}
                }else done('Доставка не подтверждена ('+after.status+'). Автоматического повтора нет.',after);
            });
        }
        dump(function(state){
            if(state.status==='present')return done('Уже есть в CUB. Запись пропущена.');
            if(state.status!=='absent')return done('Запись заблокирована: '+state.status);
            before=state;
            // Keep a durable one-shot marker before the request. No credentials,
            // source URLs or personal titles in the journal. Conservative across
            // account changes: same profile/card/group stays blocked after attempt.
            var key='rezka_cub_manual_v1:'+ctx.profile+':'+group+':'+card.id;
            try{
                if(!/^[a-zA-Z0-9_-]{1,80}$/.test(ctx.profile))return done('Не подтверждён ID профиля');
                if(localStorage.getItem(key))return done('Ранее была попытка доставки. Повтор заблокирован.');
                localStorage.setItem(key,'attempted');
                if(localStorage.getItem(key)!=='attempted')return done('Журнал не сохранён; запись отменена.');
            }catch(ignore){return done('Локальный журнал недоступен; запись отменена.');}
            if(!guard())return;
            attempted=true;
            // Use the same endpoint and fields as Lampa Bookmarks.processQueue.
            // Avoid its deferred queue: credentials are captured at invocation.
            try{
                api.load('bookmarks/add',{}, {type:group,data:JSON.stringify(card),card_id:card.id,id:0})
                    .then(readback,readback);
            }catch(ignore){readback();}
        });
    }
    function cubPreflightRun(pilot){
        if(cubPreflightBusy||cubDeliveryBusy)return Lampa.Noty.show('CUB: проверка уже выполняется');
        pilot=pilot===true;
        if(!Lampa.Select||typeof Lampa.Select.show!=='function')return Lampa.Noty.show('CUB: меню недоступно');
        var ctx=cubPreflightContext();
        if(!ctx)return Lampa.Noty.show('CUB: войдите в аккаунт и включите синхронизацию');
        cubPreflightBusy=true;
        var ended=false,timeout=null,rows=[],favorites=null,history=null,dump=null,choices=[];
        function finish(reason){
            if(ended)return;
            ended=true;clearTimeout(timeout);cubPreflightBusy=false;
            if(!cubPreflightSame(ctx)){rows=[];choices=[];reason='Аккаунт, профиль или источник изменился. Результат отброшен.';}
            if(reason)rows.unshift({title:reason});
            rows.unshift({title:'Только диагностика · записей в CUB: 0'});
            if(pilot&&choices.length&&!reason){
                rows.unshift({title:'Выберите один кандидат. Запись только после отдельного подтверждения.'});
                var expires=Date.now()+300000,used=false;
                Lampa.Select.show({title:'HDRezka → CUB: ручной тест',items:rows,onSelect:function(selected){
                    if(used||Date.now()>expires||!cubPreflightSame(ctx)||!selected||
                        !Number.isInteger(selected.cubChoice)||!choices[selected.cubChoice])return;
                    var choice=choices[selected.cubChoice];
                    used=true;
                    Lampa.Select.show({title:'Подтвердите совпадение и добавление',items:[
                        {title:'Отмена',confirm:false},
                        {title:'Добавить '+(choice.card.name||choice.card.title)+' · '+(choice.card.original_name||choice.card.original_title)+
                            ' · '+(choice.card.first_air_date||choice.card.release_date)+' · TMDB '+choice.card.id+
                            ' · '+(choice.group==='book'?'Закладки':'История (обычная закладка)'),confirm:true}
                    ],onSelect:function(a){
                        if(!a||!a.confirm||Date.now()>expires||!cubPreflightSame(ctx))return;
                        cubDeliverOne(ctx,choice);
                    }});
                }});
            }else Lampa.Select.show({title:'HDRezka → CUB: проверка',items:rows,onSelect:function(){}});
        }
        function guard(){if(ended)return false;if(!cubPreflightSame(ctx)){finish('Контекст изменился');return false;}return true;}
        function read(path,cb){
            var settled=false,t=setTimeout(function(){if(!settled){settled=true;if(guard())cb('Таймаут',null);}},16000);
            function done(err,html){
                if(settled)return;settled=true;clearTimeout(t);
                if(!guard())return;
                if(err||typeof html!=='string'||html.length>2000000)return cb('Недоступно или слишком большой ответ',null);
                if(/just a moment|cf-challenge|challenge-form|loginForm/i.test(html))return cb('Требуется авторизация или проверка браузера',null);
                cb(null,html);
            }
            try{rezkaFetchFavorites(path,done);}catch(ignore){done('Ошибка чтения',null);}
        }
        timeout=setTimeout(function(){finish('Лимит времени; частичный отчёт');},pilot?150000:90000);
        Lampa.Noty.show('CUB: проверяем источники без записи…');
        read('/favorites/',function(err,html){
            if(!err){try{favorites=rezkaParseFavorites(html,1);}catch(ignore){err='Ошибка разбора';}}
            if(err||!favorites||favorites.error){
                favorites=null;rows.push({title:'Избранное HD: не подтверждено'});
            }else rows.push({title:'Избранное HD, первая страница: '+favorites.items.length+
                ' · коллекций: '+favorites.cats.length+' · далее: '+(favorites.next?'да':'не выявлено')});
            read('/continue/',function(err,html){
                if(!err&&/b-videosaves/.test(html)){try{history=rezkaParseContinue(html);}catch(ignore){err='Ошибка разбора';}}
                if(err||!history||history.error){
                    history=null;rows.push({title:'Досмотреть HD: не подтверждено'});
                }else rows.push({title:'Досмотреть HD, первая страница: '+history.items.length+' · не полный журнал'});
                readNetlify();
            });
        });
        function readNetlify(){
            if(!guard())return;
            if(!getBridge()){rows.push({title:'Netlify: не настроен'});readCub();return;}
            var settled=false,t=setTimeout(function(){done(null);},16000);
            function done(items){
                if(settled)return;settled=true;clearTimeout(t);if(!guard())return;
                rows.push({title:Array.isArray(items)?'Netlify: '+items.length+' последних карточек (без подтверждения аккаунта)':'Netlify: не подтверждено'});
                readCub();
            }
            try{rezkaWatchRequest('GET',null,function(data){done(data&&Array.isArray(data.items)?data.items:null);},function(){done(null);});}
            catch(ignore){done(null);}
        }
        function readCub(){
            if(!guard())return;
            try{
                Lampa.Account.Api.load('bookmarks/dump',{dataType:'text'}).then(function(raw){
                    if(!guard())return;
                    dump=cubPreflightCore.parseCubDump(raw);
                    if(dump.partial){
                        rows.push({title:'CUB: всего '+dump.shape.count+' · числовых ID '+dump.entries.length+' · нестандартных '+dump.shape.opaque+' · некорректных '+dump.shape.invalid});
                        rows.push({title:'Частичная диагностика CUB. Запись заблокирована; нестандартные ID сохранены на сервере.'});
                        preview();return;
                    }
                    if(!dump.ok){
                        var sh=dump.shape||{};
                        rows.push({title:'CUB: причина '+dump.reason});
                        rows.push({title:'Типы: '+['input','root','bookmarks','version','data','results','success','secuses'].map(function(k){
                            return k+'='+String(sh[k]||'—');
                        }).join(' · ')});
                        if(typeof sh.count==='number')rows.push({title:'CUB: записей '+sh.count+' · некорректных '+(typeof sh.invalid==='number'?sh.invalid:'—')});
                        if(sh.row)rows.push({title:'CUB: тип проблемной записи '+sh.row+' · type='+sh.rowType+' · card_id='+sh.rowCardId+' · data='+sh.rowData});
                        return finish('CUB: формат свежего списка не подтверждён');
                    }
                    rows.push({title:'CUB: свежий список '+dump.entries.length+' закладок; ревизия '+dump.version});
                    preview();
                }).catch(function(){if(guard())finish('CUB: серверный список недоступен');});
            }catch(ignore){finish('CUB: интерфейс чтения недоступен');}
        }
        function preview(){
            var f=cubPreflightCore.sampleItems(favorites?favorites.items:[],ctx.domain,pilot?12:5);
            var historyRows=history?history.items.map(function(item){
                var year=String(item.details||'').match(/\b(?:19|20)\d{2}\b/);
                return {title:item.title,url:item.url,year:year?year[0]:''};
            }):[];
            var h=cubPreflightCore.sampleItems(historyRows,ctx.domain,5);
            rows.push({title:'Выборка: '+(f.items.length+h.items.length)+' · вне лимита: '+(f.skipped+h.skipped)+
                ' · дубли: '+(f.duplicates+h.duplicates)+' · некорректные: '+(f.invalid+h.invalid)});
            var tasks=f.items.map(function(item){return {item:item,group:'book'};}).concat(
                h.items.map(function(item){return {item:item,group:'history'};}));
            var labels={missing_identity:'недостаточно данных',cub_unverified:'CUB не проверен',
                search_unavailable:'поиск недоступен / пуст',search_partial:'поиск неполный',no_exact_candidate:'нет точного кандидата',
                ambiguous:'неоднозначно',id_conflict:'конфликт ID',already_present:'уже есть',review_required:'требуется подтверждение',review_required_partial:'кандидат; список CUB частичный, запись запрещена'};
            function next(){
                if(!guard())return;
                if(!tasks.length)return finish();
                var task=tasks.shift(),item=task.item;
                function result(answer){
                    if(!guard())return;
                    var status=cubPreflightCore.inspectCandidate(item,answer,dump,task.group);
                    var row={title:(task.group==='book'?'Закладки: ':'История: ')+item.title+
                        (item.year?' ('+item.year+')':'')+' · '+(labels[status.status]||status.status)+
                        (status.id?' · TMDB '+status.id:'')};
                    if(pilot){
                        var card=cubPreflightCore.candidateCard(item,answer,status);
                        if(card){row.cubChoice=choices.length;choices.push({card:card,group:task.group});
                            row.title=(task.group==='book'?'Добавить в закладки: ':'Добавить карточку в историю: ')+item.title+' · TMDB '+card.id;}
                    }
                    rows.push(row);
                    next();
                }
                if(!item.kind||!item.year||!Lampa.Api||typeof Lampa.Api.search!=='function')return result(null);
                var settled=false,t=setTimeout(function(){complete(null);},6000);
                function complete(answer){if(settled)return;settled=true;clearTimeout(t);result(answer);}
                try{Lampa.Api.search({query:encodeURIComponent(item.title)},complete);}catch(ignore){complete(null);}
            }
            next();
        }
    }

    function addSettings() {
        Lampa.SettingsApi.addComponent({
            component: 'rezka',
            name: 'HDREZKA',
            icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M4 4h16v16H4z" stroke="currentColor" stroke-width="2"/>' +
                '<path d="M9 8l6 4-6 4V8z" fill="currentColor"/></svg>'
        });

        rezkaAddButtonSettings();
        Lampa.SettingsApi.addParam({component:'rezka',param:{name:'rezka_cub_preflight',type:'button'},
            field:{name:'CUB: диагностика импорта',description:'Проверить избранное, историю и совпадения. Без записи.'},
            onChange:function(){cubPreflightRun(false);}});
        Lampa.SettingsApi.addParam({component:'rezka',param:{name:'rezka_cub_manual_delivery',type:'button'},
            field:{name:'CUB: тест одной записи',description:'Ручное подтверждение и проверка доставки одной карточки. Без массового импорта.'},
            onChange:function(){cubPreflightRun(true);}});

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: STORAGE.domain, type: 'input', values: '', default: 'https://rezka.fi' },
            field: { name: 'Домен HDREZKA', description: 'По умолчанию rezka.fi. Можно сменить на рабочее зеркало.' },
            onChange: function () { Lampa.Storage.set(STORAGE.status, 'guest'); }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: STORAGE.login, type: 'input', values: '', default: '' },
            field: { name: 'Логин / E-mail', description: 'Email или имя пользователя HDREZKA' }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_login_button', type: 'button' },
            field: { name: 'Войти в аккаунт', description: statusLabel() },
            onChange: function () {
                var login = String(Lampa.Storage.get(STORAGE.login) || '').trim();
                if (!login) {
                    Lampa.Noty.show('Сначала укажите логин HDRezka');
                    return;
                }
                if (!Lampa.Input || !Lampa.Input.edit) {
                    Lampa.Noty.show('В этой версии Lampa нет безопасного диалога ввода');
                    return;
                }
                Lampa.Input.edit({
                    value: '', title: 'Пароль HDRezka',
                    free: true, nosave: true
                }, function (password) {
                    if (!password) return;
                    Lampa.Noty.show('Проверяем соединение и авторизацию…');
                    authenticate(login, password, function (ok, msg) {
                        Lampa.Noty.show((ok ? '✓ ' : '✗ ') + msg);
                        $('[data-name="rezka_login_button"] .settings-param__descr')
                            .text(statusLabel());
                    });
                });
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_logout_button', type: 'button' },
            field: { name: 'Выйти из аккаунта', description: 'Очистить локальный статус; серверную сессию это не закрывает' },
            onChange: function () {
                logout();
                if (getBridge()) {
                    bridgeRequest(bridgeURL('/v1/logout'), '', function () {
                        Lampa.Noty.show('Сессия личного шлюза закрыта');
                    }, function (message) {
                        Lampa.Noty.show('Локальный выход выполнен, шлюз: ' + message);
                    });
                } else Lampa.Noty.show('Локальный статус очищен. Cookie браузера могут остаться.');
                $('[data-name="rezka_login_button"] .settings-param__descr').text(statusLabel());
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_open_favorites', type: 'button' },
            field: { name: 'Открыть избранное HDRezka', description: 'Мои коллекции' },
            onChange: function () { rezkaFavoritesOpen('', 1); }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_open_continue', type: 'button' },
            field: { name: 'Досмотреть HDRezka',
                description: 'История сайта и синхронизация просмотров между устройствами' },
            onChange: rezkaContinueOpen
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_connection_check', type: 'button' },
            field: {
                name: 'Проверить связь с HDRezka',
                description: 'Проверка сети и CORS без отправки пароля'
            },
            onChange: function () {
                Lampa.Noty.show('Проверяем доступ к сайту HDRezka…');
                rezkaFetchFavorites('/favorites/', function (error, html) {
                    if (error) Lampa.Noty.show('HDRezka: ' + error);
                    else {
                        var parsed = rezkaParseFavorites(html, 1);
                        Lampa.Noty.show(parsed.error ?
                            'Сеть доступна; ' + parsed.error :
                            'Сеть и избранное доступны');
                    }
                });
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: STORAGE.bridge, type: 'input', values: '', default: '' },
            field: { name: 'Личный HTTPS-шлюз',
                description: 'Адрес своего сервера, без /v1; например https://rezka.example.com' }
        });
        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_bridge_token_edit', type: 'button' },
            field: { name: 'Токен личного шлюза',
                description: getBridgeToken() ? 'Токен настроен (скрыт)' : 'Токен не задан' },
            onChange: function () {
                if (!Lampa.Input || !Lampa.Input.edit) return;
                Lampa.Input.edit({
                    value: '', title: 'Токен личного шлюза', free: true, nosave: true
                }, function (value) {
                    if (!value || String(value).trim().length < 32) {
                        Lampa.Noty.show('Токен должен содержать не менее 32 символов'); return;
                    }
                    Lampa.Storage.set(STORAGE.token, String(value).trim());
                    Lampa.Noty.show('Токен сохранён');
                    $('[data-name="rezka_bridge_token_edit"] .settings-param__descr')
                        .text('Токен настроен (скрыт)');
                });
            }
        });
        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: 'rezka_bridge_test', type: 'button' },
            field: { name: 'Проверить личный шлюз', description: 'Сессия, CORS и доступ к зеркалу' },
            onChange: function () {
                if (!getBridge()) {
                    Lampa.Noty.show('Сначала укажите адрес шлюза'); return;
                }
                bridgeRequest(bridgeURL('/v1/status'), false, function (response) {
                    var data;
                    try { data = JSON.parse(response); }
                    catch (ignore) { Lampa.Noty.show('Неверный ответ шлюза'); return; }
                    Lampa.Noty.show(data.authenticated ? 'HDRezka: сессия активна' :
                        data.gateway ? 'HDRezka: закрытое зеркало требует отдельного входа' :
                        data.cloudflare ? 'HDRezka: Cloudflare блокирует сервер' :
                        'Шлюз доступен; авторизация HDRezka не подтверждена');
                }, function (message) { Lampa.Noty.show('Шлюз: ' + message); });
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'rezka',
            param: { name: STORAGE.proxy, type: 'input', values: '', default: '' },
            field: {
                name: 'CORS-прокси (опц.)',
                description: 'Устаревший режим. Для iPhone используй собственный HTTPS-шлюз выше'
            }
        });
    }

    /* ====================================================
     *  Bootstrap
     * ==================================================== */
    function registerManifest() {
        try {
            if (!Lampa.Manifest) Lampa.Manifest = {};
            // Старые билды: plugins — объект; новые: массив.
            if (Array.isArray(Lampa.Manifest.plugins)) {
                var already = Lampa.Manifest.plugins.some(function (p) {
                    return p && p.component === manifest.component;
                });
                if (!already) Lampa.Manifest.plugins.push(manifest);
            } else if (typeof Lampa.Manifest.plugins === 'object' && Lampa.Manifest.plugins) {
                Lampa.Manifest.plugins[manifest.component] = manifest;
            } else {
                // Поле отсутствует — создаём как объект (наиболее совместимый вариант)
                var box = {};
                box[manifest.component] = manifest;
                Lampa.Manifest.plugins = box;
            }
        } catch (err) {
            console.log('REZKA', 'manifest register failed', err && err.message);
        }
    }


    // Universal Sync source adapter, fixed-account opt-in pilot. No writes.
    // The local configured login is not independent proof of upstream identity.

    // Film-specific metadata only. Never inspect arbitrary page-wide links,
    // recommendation blocks or raw scripts for IMDb identity.
    function rezkaUniversalIdentityMetadata(doc,domain,sourceId,verifiedKind){
        var imdb=[],links=doc.querySelectorAll('.b-post__info a[href], .b-post__rating_table a[href], .b-post__rating a[href], .b-post__info [itemprop="sameAs"][href]');
        function accept(raw){
            try{
                var u=new URL(raw,domain),m=u.pathname.match(/^\/title\/(tt\d{7,12})\/?$/);
                if(u.protocol==='https:'&&/^(?:www\.)?imdb\.com$/i.test(u.hostname)&&!u.username&&!u.password&&m&&imdb.indexOf(m[1])<0)imdb.push(m[1]);
            }catch(ignore){}
        }
        for(var i=0;i<links.length;i++)accept(links[i].getAttribute('href'));
        var orig=doc.querySelector('.b-post__origtitle'),originalTitle=orig?String(orig.textContent||'').trim().slice(0,200):'';
        var directors=[],runtime=null,years=[],ranges=[],invalidYearRange=false,rows=doc.querySelectorAll('.b-post__info tr');
        function name(n){n=String(n||'').trim();if(n&&n.length<=120&&directors.indexOf(n)<0&&directors.length<10)directors.push(n);}
        for(var j=0;j<rows.length;j++){
            var cells=rows[j].querySelectorAll('td,th');
            if(cells.length<2)continue;
            var label=String(cells[0].textContent||'').trim().toLowerCase().replace(/[:：]$/,'').trim(),value=cells[1];
            if(/^(?:режисс[её]р|режисс[её]ры|director|directors)$/.test(label)){
                var names=value.querySelectorAll('a[href], [itemprop="name"]');
                for(var k=0;k<names.length;k++)name(names[k].textContent);
            }
            if(/^(?:год|год выпуска|год выхода|year|release year)$/.test(label)){
                var yearText=String(value.textContent||'').trim(),y=yearText.match(/^(18|19|20)\d{2}$/);
                if(y&&years.indexOf(y[0])<0)years.push(y[0]);
                // A verified series' explicitly labelled run range identifies
                // its premiere year. Never infer a movie year from a range.
                if(verifiedKind==='tv'&&!y){
                    var range=yearText.match(/^((?:18|19|20)\d{2})\s*[-–—]\s*((?:18|19|20)\d{2}|…|\.{3}|н\.?\s*в\.?|настоящее время)?$/i);
                    if(range){
                        if(range[2]&&/^\d{4}$/.test(range[2])&&Number(range[2])<Number(range[1]))invalidYearRange=true;
                        else if(ranges.indexOf(range[1])<0)ranges.push(range[1]);
                    }
                }
            }
            if(/^(?:время|продолжительность|runtime|duration)$/.test(label)){
                var raw=String(value.textContent||'').trim(),m=raw.match(/^(\d{1,3})\s*(?:мин(?:ут[аы]?)?\.?|min(?:utes)?\.?)(?:\s*\/\s*\d{1,2}:\d{2})?$/i);
                if(m&&Number(m[1])>=20&&Number(m[1])<=360)runtime=Number(m[1]);
            }
        }
        var allYears=years.concat(ranges).filter(function(y,i,a){return a.indexOf(y)===i;});
        return {sourceId:sourceId,imdbId:imdb.length===1?imdb[0]:null,imdbConflict:imdb.length>1,originalTitle:originalTitle,directors:directors,runtime:runtime,year:!invalidYearRange&&allYears.length===1?allYears[0]:'',identityVerified:true};
    }


    // The continue list is a resume observation, NOT a full watch journal.
    // Only explicit offset-aware timestamps are accepted as playback-date
    // evidence; display strings, relative dates and watched icons are not timecodes.
    function rezkaUniversalContinueRows(doc,parsed,domain){
        if(!parsed||parsed.error||!Array.isArray(parsed.items))throw Error('history_parser_rejected');
        if(doc.querySelector('#challenge-form, .cf-challenge, form[action*="login"] input[name="login_password"]')||
           /just a moment|checking your browser|attention required|^(?:вход|login|sign in)\s*$/i.test(String(doc.title||'')))
            throw Error('history_not_authenticated');
        var rows=doc.querySelectorAll('.b-videosaves__list_item[id^="videosave"]');
        if(rows.length>3000)throw Error('history_row_limit');
        var indexed=Object.create(null),skipped=Object.create(null),rejected=[];
        // The UI parser can skip missing/deleted entries. Preserve the exact DOM
        // index rather than pairing a compacted item array with unfiltered rows.
        // Require an explicit accounting of every DOM row; no implicit skip.
        if(parsed.rowCount!==rows.length||!Array.isArray(parsed.skipped))throw Error('history_parser_partial');
        parsed.items.forEach(function(item){
            var i=item.rowIndex;
            if(!Number.isInteger(i)||i<0||i>=rows.length||indexed[i])throw Error('history_parser_partial');
            indexed[i]=item;
        });
        parsed.skipped.forEach(function(x){
            if(!x||!Number.isInteger(x.index)||x.index<0||x.index>=rows.length||indexed[x.index]||skipped[x.index]||
               !['missing_link','invalid_url','missing_title'].includes(x.reason))throw Error('history_parser_partial');
            skipped[x.index]=x.reason;
        });
        if(Object.keys(indexed).length+Object.keys(skipped).length!==rows.length)throw Error('history_parser_partial');
        if(!rows.length)throw Error('history_empty_unverified');
        var seen=Object.create(null),paths=Object.create(null),out=[];
        function label(v,n){return String(v||'').trim().replace(/\s+/g,' ').slice(0,n);}
        function number(v,max){return /^\d{1,4}$/.test(String(v||''))&&Number(v)<=max?Number(v):null;}
        for(var i=0;i<rows.length;i++){
            var row=rows[i],item=indexed[i],key=String(row.getAttribute('id')||'');
            if(!/^videosave[a-zA-Z0-9_-]{1,80}$/.test(key)||seen[key])throw Error('history_row_identity');
            seen[key]=true;
            if(skipped[i]){
                var link=row.querySelector('.td.title a[href]'),sourceId=null;
                // Quarantine an identifiable row, never promote it to a new
                // playback when its title becomes available on a later scan.
                if(skipped[i]==='missing_title'&&link&&typeof link.getAttribute==='function'){
                    try{
                        var qurl=new URL(link.getAttribute('href'),domain),qm=qurl.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/(?:[^/]+\/)*([1-9]\d{0,11})(?:-[^/]+)?\.html\/?$/i);
                        if(qm&&qurl.origin===new URL(domain).origin&&!qurl.username&&!qurl.password){
                            if(paths[qm[2]]&&paths[qm[2]]!==qurl.pathname)throw Error('history_media_conflict');
                            sourceId=qm[2];paths[sourceId]=qurl.pathname;
                        }
                    }catch(e){if(e&&e.message==='history_media_conflict')throw e;}
                }
                rejected.push({rowId:key,sourceId:sourceId,reason:skipped[i]});continue;
            }
            var u=new URL(item.url),m=u.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/(?:[^/]+\/)*([1-9]\d{0,11})(?:-[^/]+)?\.html\/?$/i);
            if(!m||u.origin!==new URL(domain).origin||u.username||u.password)throw Error('history_media_identity');
            if(paths[m[2]]&&paths[m[2]]!==u.pathname)throw Error('history_media_conflict');
            paths[m[2]]=u.pathname;
            var hint=rezkaContinueHints(item.info),kind=m[1].toLowerCase(),type=kind==='films'?'movie':kind==='series'||kind==='tv-series'?'tv':'';
            var year=(String(item.details||'').match(/\b(?:19|20)\d{2}\b/g)||[]).filter(function(y,j,a){return a.indexOf(y)===j;});
            var date=row.querySelector('.td.date'),time=date&&date.querySelector('time[datetime]');
            var raw=time?String(time.getAttribute('datetime')||''):'',at=null;
            if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)){
                var v=Date.parse(raw);if(Number.isSafeInteger(v)&&v>0)at=v;
            }
            var season=number(hint.season,999),episode=number(hint.episode,9999);
            if(type!=='tv'||season===null||episode===null||episode<1){season=null;episode=null;}
            var title=label(item.title,200);if(!title)throw Error('history_title_missing');
            out.push({rowId:key,sourceId:m[2],title:title,year:year.length===1?year[0]:'',kind:type,
                season:season,episode:episode,voice:label(hint.voice,100),dateLabel:label(item.date,100),watchedMarker:item.watched===true,
                sourceDateMs:at});
        }
        // Keep stable row order independent of the site's sort order.
        out.sort(function(a,b){return a.rowId.localeCompare(b.rowId);});
        if(!out.length)throw Error('history_empty_unverified');
        rejected.sort(function(a,b){return a.rowId.localeCompare(b.rowId);});
        var reasons=Object.create(null);rejected.forEach(function(x){reasons[x.reason]=(reasons[x.reason]||0)+1;});
        return {items:out,paths:paths,rejected:rejected,diagnostics:{rawRows:rows.length,acceptedRows:out.length,skippedRows:rejected.length,reasons:reasons}};
    }

    // Each adapter operation has a hard total budget in addition to the
    // per-request limit. Timeout aborts the actual XHR and ignores late replies.
    function rezkaUniversalRead(start,deadline,guard,max,code){
        return new Promise(function(resolve,reject){
            var handle=null,settled=false,remaining=deadline-Date.now(),timer=null;
            if(remaining<=0){reject(Error('source_deadline'));return;}
            function finish(raw,error){
                if(settled)return;
                settled=true;clearTimeout(timer);
                if(error&&handle&&typeof handle.abort==='function')try{handle.abort();}catch(ignore){}
                try{
                    guard();
                    if(error)throw Error(error);
                    if(Date.now()>deadline)throw Error('source_deadline');
                    if(typeof raw!=='string'||raw.length>max)throw Error(code);
                    resolve(raw);
                }catch(e){reject(e);}
            }
            timer=setTimeout(function(){finish(null,Date.now()>=deadline?'source_deadline':code);},Math.min(22000,remaining));
            try{handle=start(function(raw){finish(raw,null);},function(){finish(null,code);});}catch(ignore){finish(null,code);}
        });
    }
    function rezkaUniversalSource(){
        var busy=false,lastReport=null,lastVerified=null,lastContext=null,lastPaths=null,lastHistoryContext=null,lastHistoryPaths=null;
        function configuration(){
            if(!isLoggedIn()||!getBridge()||getBridgeToken().length<32)return null;
            var domain=new URL(getDomain()),bridge=new URL(getBridge());
            if(domain.protocol!=='https:'||bridge.protocol!=='https:'||domain.username||domain.password||bridge.username||bridge.password)return null;
            return {scope:JSON.stringify([domain.origin,bridge.origin]),domain:getDomain(),bridge:getBridge(),
                token:getBridgeToken(),login:String(Lampa.Storage.get(STORAGE.login,'')||'')};
        }
        function context(){
            try{var c=configuration();return c?{scope:c.scope}:null;}catch(ignore){return null;}
        }
        async function scan(options){
            if(busy)throw Error('source_busy');
            var initial=configuration();if(!initial)throw Error('source_not_authenticated');
            busy=true;
            var deadline=Date.now()+150000;
            var requests=0,paths=Object.create(null);
            var detail={phase:'status',collections:0,unknownCounts:0,pages:0,pathOnly:0,checkedCards:0,requests:0};
            lastReport=detail;
            function fail(code){throw Error(code);}
            function guard(){
                var c=configuration();
                if(!c||Object.keys(initial).some(function(k){return initial[k]!==c[k];}))throw Error('source_scope_changed');
            }
            function read(path){
                guard();
                if((detail.requests=++requests)>80)throw Error('source_request_limit');
                return rezkaUniversalRead(function(ok,fail){return rezkaFetchFavorites(path,function(err,html){if(err)fail();else ok(html);});},deadline,guard,2000000,'source_read_failed');
            }
            async function status(){
                guard();if((detail.requests=++requests)>80)throw Error('source_request_limit');
                var raw=await rezkaUniversalRead(function(ok,fail){return bridgeRequest(bridgeURL('/v1/status'),false,ok,fail);},deadline,guard,2000000,'source_status_failed');
                var r;
                try{r=JSON.parse(raw);}catch(ignore){throw Error('source_not_authenticated');}
                if(!r||r.ok!==true||r.authenticated!==true||r.origin!==new URL(initial.domain).origin)throw Error('source_not_authenticated');
            }
            function parse(html,p,phase){
                var doc=new DOMParser().parseFromString(html,'text/html'),r=rezkaParseFavorites(html,p);
                var title=String(doc.title||'');
                if(doc.querySelector('#challenge-form, .cf-challenge')||/just a moment|checking your browser|attention required/i.test(title))
                    throw Error('source_'+phase+'_challenge');
                if(doc.querySelector('form[action*="login"] input[name="login_password"]')||/^(?:вход|login|sign in)\s*$/i.test(title.trim()))
                    throw Error('source_'+phase+'_login');
                if(r.error)throw Error('source_'+phase+'_parser_rejected');
                var cards=doc.querySelectorAll('.b-content__inline_item'),cats=doc.querySelectorAll('a.b-favorites_content__cats_list_link');
                // The actual favorites parser supports mirrors without the optional
                // b-favorites_content wrapper. Require collection-specific structural
                // evidence instead; a generic public film grid or user header alone
                // must never advance the baseline.
                if(!cats.length&&!doc.querySelector('.b-favorites_content'))throw Error('source_'+phase+'_structure');
                if(cards.length!==r.items.length||cats.length!==r.cats.length)throw Error('source_'+phase+'_parser_partial');
                return {doc:doc,parsed:r};
            }
            function optionalCount(raw){
                raw=String(raw==null?'':raw).trim();
                var m=raw.match(/^\(?\s*(\d{1,5}|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*\)?$/);
                if(!m)return null;
                var n=Number(m[1].replace(/\s/g,''));
                return Number.isSafeInteger(n)&&n<=20000?n:null;
            }
            function categories(x){
                var seen=Object.create(null);
                if(!x.parsed.cats.length||x.parsed.cats.length>40)fail('source_categories_unverified');
                x.parsed.cats.forEach(function(c){
                    if(!/^(?:0|[1-9]\d{0,11})$/.test(c.id))fail('source_category_id');
                    var n=optionalCount(c.count);
                    if(Object.prototype.hasOwnProperty.call(seen,c.id)){
                        if(seen[c.id]!==null&&n!==null&&seen[c.id]!==n)fail('source_category_conflict');
                        if(seen[c.id]===null)seen[c.id]=n;
                    }else seen[c.id]=n;
                });
                var ids=Object.keys(seen).sort();
                if(ids.length>10)fail('source_category_limit');
                return ids.map(function(id){return {id:id,count:seen[id]};});
            }
            function item(row,node){
                var u=new URL(row.url),m=u.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/(?:[^/]+\/)*([1-9]\d{0,11})(?:-[^/]+)?\.html\/?$/i);
                if(u.origin!==new URL(initial.domain).origin||u.username||u.password||!m)throw Error('source_identity_unverified');
                // The public film ID in a canonical path is useful for observing
                // memberships, but is not independent proof of a TMDB mapping.
                var id=node.getAttribute('data-id'),marker=String(id==null?'':id).trim();
                if(marker&&marker!==m[2])fail('source_identity_conflict');
                if(!marker)detail.pathOnly++;
                detail.checkedCards++;
                if(paths[m[2]]&&paths[m[2]]!==u.pathname)fail('source_identity_conflict');
                paths[m[2]]=u.pathname;
                var kind=m[1].toLowerCase(),type=kind==='films'?'movie':kind==='series'||kind==='tv-series'?'tv':'';
                return {sourceId:m[2],title:String(row.title||'').slice(0,200),year:String(row.year||''),kind:type};
            }
            function indexOfPage(page,category,current){
                var links=page.doc.querySelectorAll('.b-navigation a[href], .b-pagination a[href]'),max=current,immediate=false;
                for(var i=0;i<links.length;i++){
                    var url=rezkaSiteURL(links[i].getAttribute('href'));
                    if(!url)continue;
                    var path=new URL(url).pathname,m=path.match(/^\/favorites\/(?:(\d+)\/)?(?:page\/(\d+)\/?)?$/);
                    if(!m||(m[1]||'')!==category)continue;
                    var n=Number(m[2]||1);
                    if(!Number.isSafeInteger(n)||n<1||n>20)fail('source_page_limit');
                    max=Math.max(max,n);
                    if(n===current+1)immediate=true;
                }
                // Follow the same category only, reject visible pagination gaps.
                if(max>current&&!immediate)fail('source_pagination_gap');
                if(page.parsed.next!==immediate)fail('source_pagination_scope');
                return immediate;
            }
            function compatibleCategories(expected,actual){
                if(expected.length!==actual.length)return false;
                return expected.every(function(c,i){
                    return c.id===actual[i].id&&(c.count===null||actual[i].count===null||c.count===actual[i].count);
                });
            }
            async function pass(){
                detail.phase='index';
                var root=parse(await read('/favorites/'),1,'index'),before=categories(root),all=Object.create(null),memberships=[];
                detail.collections=before.length;detail.unknownCounts=before.filter(function(c){return c.count===null;}).length;
                // The root may be an aggregate or a separate default list. Scan
                // it as well, never assume that the category union covers it.
                var scopes=[{id:'',count:null}].concat(before);
                for(var i=0;i<scopes.length;i++){
                    var c=scopes[i],seen=Object.create(null),done=false,total=0;
                    detail.phase=c.id?'collection':'root';
                    for(var p=1;p<=20;p++){
                        var path='/favorites/'+(c.id?c.id+'/':'')+(p>1?'page/'+p+'/':'');
                        var page=!c.id&&p===1?root:parse(await read(path),p,c.id?'collection':'index');
                        detail.pages++;
                        var nodes=page.doc.querySelectorAll('.b-content__inline_item');
                        if(!compatibleCategories(before,categories(page)))fail('source_categories_changed');
                        for(var j=0;j<page.parsed.items.length;j++){
                            var v=item(page.parsed.items[j],nodes[j]);
                            if(seen[v.sourceId])fail('source_duplicate');
                            seen[v.sourceId]=true;total++;
                            if(all[v.sourceId]&&JSON.stringify(all[v.sourceId])!==JSON.stringify(v))fail('source_identity_conflict');
                            all[v.sourceId]=v;
                        }
                        if(total>20000||(c.count!==null&&total>c.count))fail('source_count_mismatch');
                        var hasNext=indexOfPage(page,c.id,p);
                        if(!hasNext){
                            if(c.count!==null&&total!==c.count)fail('source_count_mismatch');
                            // Missing counters do not block nonempty read-only
                            // observations. Empty without explicit zero is unsafe.
                            // Root can legitimately contain only collection links.
                            if(c.id&&c.count===null&&total===0)fail('source_empty_unverified');
                            done=true;break;
                        }
                        if(!nodes.length||(c.count!==null&&total===c.count))fail('source_pagination_invalid');
                    }
                    if(!done)fail('source_page_limit');
                    memberships.push({id:c.id,observed:total,ids:Object.keys(seen).sort()});
                }
                detail.phase='index_recheck';
                if(JSON.stringify(categories(parse(await read('/favorites/'),1,'index')))!==JSON.stringify(before))fail('source_categories_changed');
                return {collections:before,memberships:memberships,items:Object.keys(all).sort().map(function(k){return all[k];})};
            }
            try{
                await status();var a=await pass(),b=a;
                var fingerprint=JSON.stringify(a),sameScope=lastContext&&Object.keys(initial).every(function(k){return initial[k]===lastContext[k];});
                var fast=!!(options&&options.forceFull===false&&sameScope&&lastVerified===fingerprint);
                if(!fast){paths=Object.create(null);b=await pass();if(fingerprint!==JSON.stringify(b))fail('source_snapshot_changed');}
                detail.phase='status_recheck';await status();guard();
                lastVerified=fingerprint;lastContext=initial;lastPaths=paths;detail.passes=fast?1:2;
                // Even with exact visible counts this is an observation, not an
                // atomic provider snapshot. No automatic replay/write is authorized.
                detail.phase='complete';
                return {complete:true,authenticated:true,scope:initial.scope,items:b.items,collections:b.collections,requests:requests,
                    evidence:{mode:'observation',collections:detail.collections,unknownCounts:detail.unknownCounts,pages:detail.pages,pathOnly:detail.pathOnly,passes:detail.passes}};
            }finally{busy=false;}
        }

        async function history(){
            if(busy)throw Error('source_busy');
            var initial=configuration();if(!initial)throw Error('history_not_authenticated');
            busy=true;
            var deadline=Date.now()+80000;
            // Do not retain eligible paths after any failed scan.
            lastHistoryContext=null;lastHistoryPaths=null;
            function guard(){
                var c=configuration();
                if(!c||Object.keys(initial).some(function(k){return initial[k]!==c[k];}))throw Error('source_scope_changed');
            }
            async function read(status){
                guard();
                var raw=await rezkaUniversalRead(function(ok,fail){
                    if(status)return bridgeRequest(bridgeURL('/v1/status'),false,ok,fail);
                    return rezkaFetchFavorites('/continue/',function(err,html){if(err)fail();else ok(html);});
                },deadline,guard,3000000,'history_read_failed');
                if(status){
                    var r;try{r=JSON.parse(raw);}catch(ignore){throw Error('history_not_authenticated');}
                    if(!r||r.ok!==true||r.authenticated!==true||r.origin!==new URL(initial.domain).origin)throw Error('history_not_authenticated');
                }
                return raw;
            }
            function parse(raw){
                var doc=new DOMParser().parseFromString(raw,'text/html');
                return rezkaUniversalContinueRows(doc,rezkaParseContinue(raw),initial.domain);
            }
            try{
                await read(true);var a=parse(await read(false)),b=parse(await read(false));await read(true);guard();
                if(JSON.stringify(a.items)!==JSON.stringify(b.items)||JSON.stringify(a.rejected)!==JSON.stringify(b.rejected))throw Error('history_snapshot_changed');
                lastHistoryContext=initial;lastHistoryPaths=b.paths;
                return {authenticated:true,scope:initial.scope,mode:'continue_observation',items:b.items,requests:4,fullHistory:false,diagnostics:b.diagnostics,quarantine:b.rejected,snapshotProof:2};
            }finally{busy=false;}
        }
        // Resolve an external identity only from a successfully observed member.
        // Never export HTML, cookies, account labels or arbitrary URLs.
        async function evidence(sourceId,historyOnly){
            var initial=configuration(),ctx=historyOnly===true?lastHistoryContext:lastContext,paths=historyOnly===true?lastHistoryPaths:lastPaths;
            if(busy||!initial||!ctx||!paths||!Object.keys(initial).every(function(k){return initial[k]===ctx[k];})||
                typeof sourceId!=='string'||!Object.prototype.hasOwnProperty.call(paths,sourceId))throw Error('source_member_unverified');
            var path=paths[sourceId];
            function guard(){
                var current=configuration();
                if(!current||!Object.keys(initial).every(function(k){return initial[k]===current[k];}))throw Error('source_scope_changed');
            }
            var html=await rezkaUniversalRead(function(ok,fail){return rezkaFetchFavorites(path,function(err,raw){if(err)fail();else ok(raw);});},Date.now()+22000,guard,2000000,'source_detail_failed');
            guard();
            var ids=[],kinds=[],re=/initCDN(Series|Movies)Events\s*\(\s*(\d+)\s*,/g,m;
            while((m=re.exec(html))!==null){if(ids.indexOf(m[2])<0)ids.push(m[2]);if(kinds.indexOf(m[1])<0)kinds.push(m[1]);}
            if(ids.length!==1||ids[0]!==sourceId)throw Error('source_detail_identity');
            var doc=new DOMParser().parseFromString(html,'text/html');
            if(doc.querySelector('#challenge-form, .cf-challenge, form[action*="login"] input[name="login_password"]'))throw Error('source_detail_unverified');
            var verifiedKind=kinds.length===1?(kinds[0]==='Series'?'tv':'movie'):'';
            var metadata=rezkaUniversalIdentityMetadata(doc,initial.domain,sourceId,verifiedKind);
            metadata.kind=verifiedKind;
            return metadata;
        }
        return Object.freeze({version:1,historyEvidenceRevision:3,context:context,scan:scan,evidence:evidence,history:history,historyEvidence:function(id){return evidence(id,true);},report:function(){return lastReport?Object.assign({},lastReport):null;}});
    }

    function startPlugin() {
        if (window.rezka_plugin_started) return;
        window.rezka_plugin_started = true;
        try {
            ensureDefaults();
            registerManifest();
            registerComponent();
            window.LampaHDRezkaResume={version:1,open:function(card,rec,context){
                // Coordinator supplies a checked record. Page identity is
                // independently rechecked after loading; never auto-start.
                if(!card||!rec||rezkaShadowMediaKey(card,context,
                    String(rec.media_key||'').indexOf('tmdb:tv:')===0)!==rec.media_key)return false;
                openRezka(Object.assign({},card),context,rec);
                return true;
            }};
            window.LampaHDRezkaUniversal=rezkaUniversalSource();
            rezkaFavoritesRegister();
            rezkaShelvesRegister();
            addSettings();
            rezkaChannelsSettingsRegister();
            addOnlineSource();
            addCardButton();
            rezkaWatchInstall();
            console.log('REZKA', 'plugin started OK');
        } catch (err) {
            console.log('REZKA', 'startPlugin error:', err && (err.stack || err.message));
            if (typeof Lampa !== 'undefined' && Lampa.Noty && Lampa.Noty.show) {
                Lampa.Noty.show('HDREZKA: ошибка старта — ' + (err && err.message));
            }
        }
    }

    function bootstrap() {
        if (typeof Lampa === 'undefined') {
            // Lampa ещё не загружена — ждём
            return setTimeout(bootstrap, 200);
        }
        if (window.appready) {
            startPlugin();
        } else if (Lampa.Listener && Lampa.Listener.follow) {
            Lampa.Listener.follow('app', function (e) {
                if (e.type === 'ready') startPlugin();
            });
            // Страховка: если событие уже прошло до нашей подписки — попробуем через секунду
            setTimeout(function () { if (window.appready) startPlugin(); }, 1000);
        } else {
            // Нет Listener — запускаем в лоб
            startPlugin();
        }
    }

    bootstrap();
})();
