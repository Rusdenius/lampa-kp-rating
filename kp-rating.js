/**
 * Lampa плагин «Кинопоиск рейтинг» v1.8.7
 * Заменяет рейтинг TMDB на карточках рейтингом Кинопоиска.
 *
 * ВАЖНО (v1.3.0): в реальном клиенте Lampa (3.4.4) событие request_secuses
 * приходит как { params, data } БЕЗ abort() и срабатывает синхронно ДО
 * params.complite(data). Поэтому архитектура такая:
 *  1) request_secuses: мгновенно подменяем vote_average у карточек, чей рейтинг
 *     уже в кеше (штатная отрисовка рисует Кинопоиск), и регистрируем все
 *     карточки в реестре «название+год → фильм».
 *  2) Для карточек без кеша — фоновый поиск в API Кинопоиска; когда рейтинг
 *     получен, допатчиваем УЖЕ отрисованные бейджи .card__vote в DOM
 *     (сопоставление карточки с фильмом по .card__title + .card__age).
 *  3) MutationObserver: новые карточки — сразу патчим, если рейтинг уже известен;
 *     если карточка не из нашего реестра — ищем по названию и году прямо из DOM.
 *
 * Источники (Настройки → Кинопоиск → Источник API):
 *  — kinopoisk.ru (по умолчанию): официальный GraphQL Кинопоиска, БЕЗ ключа.
 *    Только POST, запрос встроен байт-точно (сервер работает по allow-list).
 *  — kinopoiskapiunofficial.tech: бесплатный ключ, ~500 запросов/день.
 *  — api.poiskkino.dev: бесплатный ключ, ~5 запросов/день (последний рубеж).
 *
 * Сеть: на Android-приложении — нативный мост Android.httpReq (без CORS),
 * в браузере — $.ajax (graphql на чужом Origin получит 403, используйте keyed-API).
 *
 * Цвета как на Кинопоиске: 7 и выше — зелёный (#3cbb5f), ниже 7 — светло-серый (#cfcfcf).
 * Окрашивается ТОЛЬКО подставленный рейтинг Кинопоиска (бейдж помечается data-kpr);
 * исходные числа TMDB на непатченных карточках не перекрашиваются.
 * Если фильма нет в Кинопоиске — на бейдже показывается символ «–» вместо рейтинга TMDB.
 * Периодическое обновление: найденные значения старше 3 дней тихо перезапрашиваются в фоне
 * (показывается сразу из кеша, свежее значение подставляется по приходу ответа).
 * Ошибки сети/сервиса не считаются «не найдено»: кеш не портится, символ «–» не ставится,
 * повтор поиска произойдёт при следующем просмотре.
 * Большие списки: запросы к API пускаются с интервалом (анти-лимит Кинопоиска);
 * отказ сервера (429/graphql) даёт временную паузу с авто-возобновлением, а не блокировку навсегда.
 * Общая база по годам (GitHub Pages): каталог Кинопоиска обходится Actions раз в неделю;
 * файл года грузится один раз за сессию — большинство рейтингов выдаётся мгновенно и без
 * запросов к Кинопоиску. База авторитетна: её значение перезаписывает прежние (в т.ч.
 * ошибочные). v1.7 сменил префикс кеша и вычищает старые записи kpr13_*.
 * v1.8: нормализация ё→е (ключи базы и кеша совпадают с базой в любой раскладке),
 * разрешение коллизий базы (приоритет записи с рейтингом), экраны с пакетной
 * вставкой карточек одним узлом («Избранное») и сериалы: данные карточки берём
 * из card_data (у сериалов .card__title в DOM пуст — клиент пишет только title),
 * сменил префикс кеша и вычищает старые записи kpr13_/kpr14_.
 * v1.8.1: окрашивается ТОЛЬКО рейтинг Кинопоиска (бейдж помечается data-kpr);
 * v1.8.2: год карточки (дата релиза TMDB) и год в каталоге КП (productionYear)
 * могут расходиться на ±1 («Грязные деньги» — 2026 на карточке, 2025 в КП) —
 * база ищет и в соседних файлах года; точное совпадение года приоритетнее,
 * соседний год отдаёт только позитивный рейтинг (без «–»).
 * v1.8.7: рейтинг КП уже в данных «Релизов» (kp_rating) — он первичен, не даёт
 * прочерков и лишних запросов; кеш очищается (префикс kpr19_).
 * v1.8.6: нулевая запись точного года больше не скрывает рейтинг из соседнего
 * года; кеш очищается от устаревших прочерков (префикс kpr16_).
 * v1.8.5: не отбрасывать карточки с отсутствующим/нулевым TMDB-рейтингом.
 * v1.8.4: база и сопоставление кандидатов учитывают original_title/name;
 * при подтверждённом «не найдено» один раз повторяется suggest по оригиналу.
 * Страница фильма: если включено, ставится нативный бейдж «KP» (поле kp_rating)
 * из кеша — обычно рейтинги на странице фильма уже показывает другой плагин.
 */
(function (global) {
  'use strict';

  var VERSION = '1.8.9';

  var CACHE_PREFIX = 'kpr19_'; // v1.8.9: подтверждённый нерейтинг теперь рисует «–» и без бейджа TMDB
  var CACHE_TTL = 60 * 60 * 24 * 30;    // 30 дней — абсолютный потолок записи
  var CACHE_TTL_NEG = 60 * 60 * 24;     // сутки для «не найдено»
  var REFRESH_AFTER = 60 * 60 * 24 * 3; // 3 дня — фоновое обновление найденного
  var MAX_PARALLEL = 3;
  var REQUEST_TIMEOUT = 8000;
  var PACE_MS = 200;        // минимальный интервал между стартами запросов (анти-лимит)
  var PAUSE_GQL = 10 * 60;  // сек: сервер отклонил graphql (allow-list/лимит)
  var PAUSE_429 = 60;       // сек: HTTP 429 — сервер просил сбавить темп
  var DB_BASE = 'https://rusdenius.github.io/lampa-kp-rating/data/';

  var SRC = {
    kp: 'kinopoisk.ru',
    kpu: 'kinopoiskapiunofficial.tech',
    kpd: 'api.poiskkino.dev'
  };
  var KEY = {
    source: 'kpr_source',
    key: 'kpr_apikey',
    replace: 'kpr_replace',
    in_full: 'kpr_in_full',
    colors: 'kpr_colors',
    snapshot: 'kpr_snapshot',
    debug: 'kpr_debug'
  };

  // общий кеш рейтингов: обновляется GitHub Actions раз в неделю, лежит рядом с плагином
  // (DB_BASE объявлен в константах выше)

  var GQL_URL = 'https://graphql.kinopoisk.ru/graphql';
  // Точный текст запроса SuggestSearch (allow-list сервера требует байт-в-байт).
  var GQL_QUERY = 'query SuggestSearch($keyword: String!, $yandexCityId: Int, $limit: Int) {\n  suggest(keyword: $keyword) {\n    top(yandexCityId: $yandexCityId, limit: $limit) {\n      topResult {\n        global {\n          ...SuggestMovieItem\n          ...SuggestPersonItem\n          ...SuggestCinemaItem\n          ...SuggestMovieListItem\n          __typename\n        }\n        __typename\n      }\n      movies {\n        movie {\n          ...SuggestMovieItem\n          __typename\n        }\n        __typename\n      }\n      persons {\n        person {\n          ...SuggestPersonItem\n          __typename\n        }\n        __typename\n      }\n      cinemas {\n        cinema {\n          ...SuggestCinemaItem\n          __typename\n        }\n        __typename\n      }\n      movieLists {\n        movieList {\n          ...SuggestMovieListItem\n          __typename\n        }\n        __typename\n      }\n      __typename\n    }\n    __typename\n  }\n}\n\nfragment ShortImage on Image {\n  avatarsUrl\n  fallbackUrl\n  __typename\n}\n\nfragment MovieHdVerticalPoster on Movie {\n  gallery {\n    posters {\n      hdVertical: vertical(override: OTT_WHEN_EXISTS) {\n        ...ShortImage\n        __typename\n      }\n      __typename\n    }\n    __typename\n  }\n  __typename\n}\n\nfragment MovieKpVerticalPoster on Movie {\n  gallery {\n    posters {\n      kpVertical: vertical {\n        ...ShortImage\n        __typename\n      }\n      __typename\n    }\n    __typename\n  }\n  __typename\n}\n\nfragment TicketOption on Movie {\n  ticketOption {\n    purchasable\n    releaseAnnounce {\n      available\n      releaseDate {\n        accuracy\n        date\n        __typename\n      }\n      __typename\n    }\n    __typename\n  }\n  __typename\n}\n\nfragment SuggestMovieItem on Movie {\n  id\n  contentId\n  title {\n    russian\n    original\n    __typename\n  }\n  rating {\n    kinopoisk {\n      isActive\n      value\n      __typename\n    }\n    __typename\n  }\n  ...MovieHdVerticalPoster\n  ...MovieKpVerticalPoster\n  viewOption {\n    buttonText\n    isAvailableOnline: isWatchable(filter: {anyDevice: false, anyRegion: false})\n    purchasabilityStatus\n    contentPackageToBuy {\n      billingFeatureName\n      __typename\n    }\n    subscriptionBadge {\n      image {\n        avatarsUrl\n        __typename\n      }\n      __typename\n    }\n    type\n    availabilityAnnounce {\n      groupPeriodType\n      announcePromise\n      availabilityDate\n      type\n      __typename\n    }\n    __typename\n  }\n  ...TicketOption\n  ... on Film {\n    productionYear\n    __typename\n  }\n  ... on TvSeries {\n    releaseYears {\n      end\n      start\n      __typename\n    }\n    __typename\n  }\n  ... on TvShow {\n    releaseYears {\n      end\n      start\n      __typename\n    }\n    __typename\n  }\n  ... on MiniSeries {\n    releaseYears {\n      end\n      start\n      __typename\n    }\n    __typename\n  }\n  __typename\n}\n\nfragment SuggestPersonItem on Person {\n  id\n  name\n  originalName\n  birthDate\n  poster {\n    avatarsUrl\n    fallbackUrl\n    __typename\n  }\n  __typename\n}\n\nfragment SuggestCinemaItem on Cinema {\n  id\n  ctitle: title\n  city {\n    id\n    name\n    geoId\n    __typename\n  }\n  __typename\n}\n\nfragment SuggestMovieListItem on MovieListMeta {\n  id\n  cover {\n    avatarsUrl\n    __typename\n  }\n  coverBackground {\n    avatarsUrl\n    __typename\n  }\n  name\n  url\n  description\n  movies(limit: 0) {\n    total\n    __typename\n  }\n  __typename\n}';

  /* ================= состояние ================= */

  var queue = [];
  var active = 0;
  var paused = false;      // пауза после 401/402 (ключевые API)
  var warned = false;      // «нет ключа» показано один раз
  var pausedUntil = 0;     // пауза до (мс): сервер отклонил graphql / HTTP 429 — временно
  var netWarned = false; // «нет ответа kinopoisk.ru» показано один раз
  var fullMarks = typeof WeakSet == 'function' ? new WeakSet() : null;

  // Реестр фильмов сессии: по TMDB id и по нормализованному названию.
  var regById = {};     // tmdbId -> entry
  var regByTitle = {};  // normTitle -> [entry]
  var regByKey = {};    // ключ поиска ('i<id>' | 't<title>|<year>') -> entry
  var inflight = {};    // ключ поиска -> true, запрос в полёте

  // Название для DOM/ключей по-прежнему одно. Для поиска сохраняем оба варианта.
  function regEntry(id, title, year, altTitle) {
    var e = regById[id];
    if (!e) {
      var t = norm(title);
      // дедупликация: тот же фильм уже зарегистрирован (по названию+году) —
      // используем существующую запись (иначе resolveCard увидит «неоднозначность»)
      if (t) {
        var dup = regByTitle[t];
        if (dup) {
          for (var i = 0; i < dup.length; i++) {
            if (dup[i].year == (year || 0)) { e = dup[i]; regById[id] = e; return e; }
          }
        }
      }
      e = { id: id, title: title, year: year || 0, r: 0, v: 0, done: false };
      regById[id] = e;
      if (t) {
        var list = regByTitle[t] || (regByTitle[t] = []);
        list.push(e);
      }
    }
    if (altTitle && norm(altTitle) != norm(title)) e.altTitle = altTitle;
    return e;
  }

  function alternateTitle(item) {
    return item.original_title || item.original_name || '';
  }

  function searchItem(item, title) {
    var copy = {};
    for (var k in item) copy[k] = item[k];
    copy.title = title;
    copy.year = item.year || yearOf(item);
    copy.originalTitle = alternateTitle(item);
    return copy;
  }

  function keyOfId(id) { return 'i' + id; }
  function keyOfTitle(title, year) { return 't' + norm(title) + '|' + (year || 0); }

  /* ================= окружение ================= */

  function Lampa() { return global.Lampa; }
  function storage() { return Lampa() && Lampa().Storage; }

  function field(name, def) {
    try {
      var v = storage().field(name);
      return v === undefined || v === null || v === '' ? def : v;
    } catch (e) { return def; }
  }

  function source() { return field(KEY.source, SRC.kp); }

  function debugOn() { return !!field(KEY.debug, false); }

  function dbg() {
    if (!debugOn()) return;
    try {
      var msg = Array.prototype.slice.call(arguments).join(' ');
      console.log('[KPR]', msg);
    } catch (e) {}
  }

  function enabled() {
    if (paused) return false;
    if (!field(KEY.replace, true)) return false;
    if (source() != SRC.kp && !field(KEY.key, '')) {
      if (!warned) {
        warned = true;
        try { Lampa().Noty.show('Плагин «Кинопоиск»: укажите API-ключ в Настройки → Кинопоиск'); } catch (e) {}
      }
      return false;
    }
    return true;
  }

  function pause401() {
    paused = true;
    try { Lampa().Noty.show('Плагин «Кинопоиск»: API-ключ отклонён (401/402). Проверьте ключ в Настройках'); } catch (e) {}
  }

  /* ================= сеть ================= */

  // opts: { method:'GET'|'POST', body:String, headers:{} }
  function net(url, opts, done) {
    opts = opts || {};
    var finished = false;
    function fin(data, err) {
      if (finished) return;
      finished = true;
      done(data, err);
    }
    var timer = setTimeout(function () { fin(null, { timeout: true }); }, REQUEST_TIMEOUT);

    var params = {
      url: url,
      dataType: 'json',
      headers: opts.headers || {}
    };
    // нативный мост определяет метод по наличию post_data (без него — GET → 404)
    if (opts.body) params.post_data = opts.body;

    var call = {
      complite: function (data) { clearTimeout(timer); fin(data); },
      error: function (e) {
        clearTimeout(timer);
        var status = 0;
        try { status = (e && e.status) || 0; } catch (er) {}
        try { if (!status && e && e.getResponseHeader) status = e.status || 0; } catch (er) {}
        if (status == 401 || status == 402) pause401();
        dbg('net error', url, status);
        fin(null, { status: status || 0 });
      }
    };

    // нативный мост приложения: без CORS, поддерживает POST (тело — строка в params.post_data)
    var A = Lampa() && Lampa().Android;
    if (A && typeof A.httpReq == 'function' && global.AndroidJS) {
      dbg('net native', params.post_data ? 'POST' : 'GET', url);
      try {
        A.httpReq(params, call);
      } catch (e) {
        // сбой моста не должен ломать общий конвейер (например GET на 404)
        dbg('net native throw', url, (e && e.message) || e);
        clearTimeout(timer);
        fin(null, { status: 0 });
      }
      return;
    }

    // фолбэк: браузер (для keyed-API; graphql на чужом Origin получает 403)
    if (global.$ && global.$.ajax) {
      global.$.ajax({
        url: url,
        type: params.post_data ? 'POST' : 'GET',
        headers: params.headers,
        data: params.post_data,
        timeout: REQUEST_TIMEOUT,
        dataType: 'json',
        success: function (d) { call.complite(d); },
        error: function (x) { call.error(x); }
      });
      return;
    }

    clearTimeout(timer);
    fin(null, { nosupport: true });
  }

  function enqueue(task) {
    queue.push(task);
    pump();
  }

  var lastStart = 0;
  function pump() {
    // темп: не пускаем запросы чаще PACE_MS — большой список не должен
    // упираться в анти-бот лимиты Кинопоиска
    while (active < MAX_PARALLEL && queue.length) {
      var wait = lastStart + PACE_MS - Date.now();
      if (wait > 0) { setTimeout(pump, wait + 5); return; }
      lastStart = Date.now();
      var task = queue.shift();
      active++;
      try { task(function () { active--; pump(); }); }
      catch (e) { active--; pump(); } // задача не должна останавливать очередь
    }
  }

  /* ================= кеш ================= */

  function cacheGet(key) {
    try {
      var raw = global.localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      var c = JSON.parse(raw);
      var ttl = (c.r > 0 ? CACHE_TTL : CACHE_TTL_NEG) * 1000; // сек -> мс
      if (!c.t || Date.now() - c.t > ttl) return null;
      return c;
    } catch (e) { return null; }
  }

  function cacheSet(key, c) {
    try { global.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(c)); } catch (e) {}
  }

  /* ================= матчинг ================= */

  function norm(s) {
    return (s || '').toString().toLowerCase()
      .replace(/ё/g, 'е') // унификация ё: TMDB пишет «ё», Кинопоиск — как попало
      .replace(/[«»"']/g, '')
      .replace(/[\.,:;!?\(\)\[\]—–\-_/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function yearOf(item) {
    return parseInt(((item.release_date || item.first_air_date || item.year || '') + '').slice(0, 4), 10) || 0;
  }

  function titleOf(item) {
    return item.title || item.name || item.original_title || item.original_name || '';
  }

  // film: { nameRu, nameEn, year }
  // Второе название участвует только в match-баллах и не удваивает год.
  function score(tmdbTitle, tmdbYear, film, alternate) {
    var s = 0;
    var names = [];
    if (film.nameRu) names.push(norm(film.nameRu));
    if (film.nameEn) names.push(norm(film.nameEn));
    var t = norm(tmdbTitle);
    for (var i = 0; i < names.length; i++) {
      if (names[i] && t) {
        if (names[i] == t) { s += 6; break; }
        if (names[i].indexOf(t) == 0 || t.indexOf(names[i]) == 0) s += 3;
      }
    }
    var ky = parseInt((film.year || 0) + '', 10) || 0;
    if (tmdbYear && ky) {
      var d = Math.abs(tmdbYear - ky);
      if (d == 0) s += 4; else if (d == 1) s += 2; else if (d > 3) s -= 4;
    }
    if (alternate) {
      var a = score(alternate, tmdbYear, film);
      if (a > s) s = a;
    }
    return s;
  }

  /* ================= источники ================= */

  // candidate: { film:{nameRu,nameEn,year}, rating, votes, active }

  function candGql(m) {
    var t = m.title || {};
    var rk = (m.rating && m.rating.kinopoisk) || {};
    var year = m.productionYear || (m.releaseYears && m.releaseYears[0] && m.releaseYears[0].start) || 0;
    return { film: { nameRu: t.russian, nameEn: t.original, year: year }, rating: rk.value, votes: 0, active: rk.isActive !== false };
  }

  function pick(cands, done) {
    var best = null, bestScore = 0;
    cands.forEach(function (c) {
      var sc = score(titleOf(c.item), yearOf(c.item), c.film, c.item.originalTitle);
      if (sc > bestScore) { bestScore = sc; best = c; }
    });
    if (best && bestScore >= 6 && best.active !== false) {
      var r = parseFloat(best.rating) || 0;
      done(Math.round(r * 10) / 10, best.votes || 0);
    } else {
      done(0); // не нашли — негативный кеш
    }
  }

  function kpRating(item, done) {
    var title = titleOf(item);
    if (!title) return done(0);
    var alt = alternateTitle(item);
    var alternateUsed = false;
    function finish(rating, votes) {
      // Альтернатива нужна только при ответе «не нашли», а не при сбое сети.
      if (rating === 0 && !alternateUsed && alt && norm(alt) != norm(title)) {
        alternateUsed = true;
        item.original_title = title;
        item.original_name = '';
        item.title = alt;
        item.name = '';
        item.originalTitle = title;
        dbg('retry original title', alt);
        return kpRating(item, done);
      }
      done(rating, votes);
    }
    var src = source();
    if (Date.now() < pausedUntil) return done(undefined); // временная пауза сервера

    if (src == SRC.kp) {
      net(GQL_URL, {
        method: 'POST',
        body: JSON.stringify({ operationName: 'SuggestSearch', variables: { keyword: title, limit: 20 }, query: GQL_QUERY }),
        headers: { 'Content-Type': 'application/json', 'service-id': '25' }
      }, function (data, err) {
        if (err || !data || data.errors) {
          if (data && data.errors) {
            // сервер отклонил graphql: ограничение/allow-list — пауза, не «навсегда»
            var was = Date.now() < pausedUntil;
            pausedUntil = Date.now() + PAUSE_GQL * 1000;
            if (!was) {
              try { Lampa().Noty.show('Плагин «Кинопоиск»: сервис просит сбавить темп — пауза 10 минут'); } catch (e) {}
            }
          } else if (err && (err.status == 429 || err.status == 403)) {
            if (Date.now() >= pausedUntil) {
              pausedUntil = Date.now() + PAUSE_429 * 1000;
              try { Lampa().Noty.show('Плагин «Кинопоиск»: ограничение запросов (429) — пауза на минуту'); } catch (e) {}
            }
          }
          if (err && !data && !netWarned) {
            netWarned = true; // сеть не дошла (мост/таймаут) — видимая диагностика
            try { Lampa().Noty.show('Плагин «Кинопоиск»: нет ответа kinopoisk.ru (код ' + ((err && err.status) || 0) + ')'); } catch (e) {}
          }
          dbg('gql fail', (err && err.status) || 'errors', title);
          return done(undefined); // ошибка сети ≠ «не найдено»: кеш и бейдж не трогаем
        }
        var top = (data.data && data.data.suggest && data.data.suggest.top) || {};
        var cands = [];
        var tr = top.topResult && top.topResult.global;
        if (tr) cands.push(candGql(tr));
        (top.movies || []).forEach(function (m) {
          if (m && m.movie) cands.push(candGql(m.movie));
        });
        cands.forEach(function (c) { c.item = item; });
        pick(cands, finish);
      });
    } else if (src == SRC.kpd) {
      net('https://api.poiskkino.dev/v1.4/movie/search?limit=10&page=1&query=' + encodeURIComponent(title),
        { headers: { 'X-API-KEY': field(KEY.key, '') } },
        function (data, err) {
          if (err || !data) return done(undefined); // ошибка сети ≠ «не найдено»
          var cands = [];
          ((data && data.docs) || []).forEach(function (d) {
            cands.push({ item: item, film: { nameRu: d.name, nameEn: d.alternativeName, year: d.year }, rating: d.rating && (d.rating.kp || d.rating.kinopoisk), votes: d.rating && (d.rating.kpVote || d.rating.kinopoiskVoteCount), active: true });
          });
          pick(cands, finish);
        });
    } else { // kinopoiskapiunofficial.tech
      net('https://kinopoiskapiunofficial.tech/api/v2.1/films/search-by-keyword?keyword=' + encodeURIComponent(title),
        { headers: { 'X-API-KEY': field(KEY.key, '') } },
        function (data, err) {
          if (err || !data) return done(undefined); // ошибка сети ≠ «не найдено»
          var cands = [];
          var films = (data && data.films) || (data && data.searchFilms && data.searchFilms.films) || [];
          films.forEach(function (f) {
            cands.push({ item: item, film: { nameRu: f.nameRu, nameEn: f.nameEn, year: parseInt(f.year, 10) || 0 }, rating: f.ratingKinopoisk || f.rating || (f.rating && f.rating.kp), votes: f.ratingKinopoiskVoteCount || (f.rating && f.rating.kpVote), active: true });
          });
          pick(cands, finish);
        });
    }
  }

  /* ================= поиск по ключу ================= */

  // item: { id?, title, year } ; key: 'i<id>' | 't<title>|<year>'
  function lookup(item, key) {
    if (inflight[key]) return;
    var e = regByKey[key];
    if (e && e.done) return;
    var c = cacheGet(key);
    if (c) {
      if (e) { e.r = c.r; e.v = c.v || 0; e.done = true; }
      dbg('cache hit', key, c.r);
      patchCards();
      // периодическое обновление: запись старше REFRESH_AFTER — обновим в фоне
      if (c.t && c.r > 0 && Date.now() - c.t > REFRESH_AFTER * 1000) fetchAndStore(item, key);
      return;
    }
    fetchAndStore(item, key);
  }

  // фоновый поиск + сохранение в кеш; по завершении допатчиваем DOM.
  // done(rating): rating>0 — найдено; 0 — подтверждённо не найдено (символ «–»);
  // undefined — ошибка сети/сервиса: кеш не портим, бейдж не трогаем, повторим позже.
  function fetchAndStore(item, key) {
    if (inflight[key]) return;
    inflight[key] = true;
    dbg('fetch', key, item.title);
    enqueue(function (next) {
      kpRating(item, function (rating, votes) {
        delete inflight[key];
        var current = regByKey[key];
        if (current && current.locked) { // пока ответил источник с kp_rating — suggestions не перезаписываем
          dbg('skip locked', key);
          next();
          return;
        }
        if (rating === undefined || rating === null) {
          dbg('skip (error)', key, 'кеш и бейдж не тронуты');
          next();
          return;
        }
        if (rating === 0) {
          var prev = cacheGet(key);
          if (prev && prev.r > 0) {
            // раньше рейтинг был найден, теперь «пусто» — вероятен ложный пропуск
            // (suggest отдал пустой ответ). Хорошую запись не затираем, «–» не ставим;
            // старый t сохранён — обновление повторится при следующем просмотре.
            dbg('keep previous rating', key, prev.r);
            next();
            return;
          }
        }
        // база авторитетна: если файл года уже загружен и содержит фильм,
        // её значение важнее ответа suggest (закрывает гонку «suggest затёр базу»)
        try {
          var db = dbSync(item.title, item.year, item.originalTitle);
          if (db && db.pending) { next(); return; } // соседний год ещё грузится — кеш не трогаем
          if (db && db.hit) { rating = db.r; votes = 0; }
        } catch (er) {}
        cacheSet(key, { r: rating || 0, v: votes || 0, t: Date.now() });
        var e = regByKey[key];
        if (e) { e.r = rating || 0; e.v = votes || 0; e.done = true; }
        dbg('done', key, rating);
        patchCards(); // и найденное (число), и подтверждённое «не найдено» (символ «–»)
        next();
      });
    });
  }

  /* ================= применение к данным (до отрисовки) ================= */

  // Нулевой или отсутствующий TMDB-рейтинг не мешает: рейтинг придёт из КП.
  function isPatchable(item) {
    return item && typeof item == 'object'
      && (item.title || item.name || item.original_title || item.original_name)
      && (item.poster_path || item.backdrop_path || item.release_date || item.first_air_date);
  }

  function isFull(item) {
    return fullMarks && fullMarks.has(item);
  }

  // подмена рейтинга в данных: карточкам — vote_average (рисует штатный шаблон),
  // странице фильма — нативный бейдж «KP» (kp_rating), бейдж «TMDB» скрывается сам (vote_average = 0)
  function applyItem(item, rating) {
    if (!(rating > 0)) return;
    if (isFull(item)) {
      item.kp_rating = rating;
      item.vote_average = 0;
    } else {
      item.vote_average = rating;
    }
  }

  // «Цифровые релизы» (CUB) уже присылают рейтинг Кинопоиска в kp_rating.
  // Это актуальное значение с самого источника: оно первично и снимает и
  // «прочерк» от нулевой записи базы, и сотни лишних запросов suggest.
  function sourceRating(item) {
    try {
      var r = parseFloat((item && (item.kp_rating || item.kinopoisk_rating)) + '');
      if (!(r > 0)) return 0;
      r = Math.round(r * 10) / 10;
      return r >= 10 ? 10 : r;
    } catch (e) { return 0; }
  }

  function applySourceRating(entry, item, rating) {
    entry.r = rating;
    entry.v = 0;
    entry.done = true;
    entry.locked = true; // база и suggest не перезаписывают актуальное значение источника
    applyItem(item, rating);
  }

  /* ================= общая база рейтингов (по годам, GitHub Pages) ================= */

  // База: data/<год>.json с манифестом. Ключ в файле — нормализованное название
  // (то же norm(), что и в плагине). Запись: [рейтинг, idКП, тип(0=фильм), жанры, страны].
  // Файл года грузится один раз за сессию — дальше рейтинг берётся мгновенно и без
  // запросов к Кинопоиску. Промах по базе (нет названия/года) — обычный путь: suggest.
  // База авторитетна: найденное ею значение перезаписывает прежние (в т.ч. ошибочные).

  var DB_MANIFEST_TTL = 60 * 60 * 24 * 7; // сек — манифест перечитывается раз в неделю
  var DB_FAIL_PAUSE = 60 * 10;            // сек — пауза между неудачными попытками базы
  var dbManifest = null;    // {v, u, years:{...}} | 'load' | null
  var dbFailAt = 0;         // когда база последний раз ошиблась
  var dbYears = {};         // год -> f-объект | 'load' | undefined
  var dbWanted = {};        // год -> true, файл уже запрошен, манифеста ещё нет

  function dbOn() { return field(KEY.snapshot, true); }

  function dbManifestFresh() {
    try {
      var raw = global.localStorage.getItem(CACHE_PREFIX + 'dbman');
      if (!raw) return null;
      var m = JSON.parse(raw);
      if (!m || !m.years) return null;
      if (Date.now() - (m.t || 0) > DB_MANIFEST_TTL * 1000) return null;
      return m;
    } catch (e) { return null; }
  }

  function dbLoadManifest() {
    if (dbManifest) return;
    var cached = dbManifestFresh();
    if (cached) { dbManifest = cached; return; }
    if (dbManifest === 'load') return;
    if (Date.now() - dbFailAt < DB_FAIL_PAUSE * 1000) return;
    dbManifest = 'load';
    net(DB_BASE + 'manifest.json', {}, function (data, err) {
      if (err || !data || !data.years) {
        dbManifest = null;
        dbFailAt = Date.now();
        dbg('db manifest fail', (err && err.status) || 'no data');
        return;
      }
      dbFailAt = 0;
      dbManifest = data;
      try {
        global.localStorage.setItem(CACHE_PREFIX + 'dbman',
          JSON.stringify({ t: Date.now(), v: data.v || 1, years: data.years }));
      } catch (e) {}
      dbg('db manifest ok, годов:', data.years ? Object.keys(data.years).length : 0);
      // годы, запрошенные до манифеста, могли не стартовать — повторим
      for (var y in dbWanted) dbEnsureYear(parseInt(y, 10) || 0);
    });
  }

  function dbEnsureYear(year) {
    if (!dbOn() || !year) return;
    dbLoadManifest();
    if (dbManifest && dbManifest !== 'load' && !dbManifest.years[year]) return; // года нет в базе
    dbWanted[year] = true;
    if (dbYears[year]) return;
    if (dbYears[year] === 'load') return;
    if (Date.now() - dbFailAt < DB_FAIL_PAUSE * 1000) return;
    dbYears[year] = 'load';
    net(DB_BASE + year + '.json', {}, function (data, err) {
      if (err && err.status == 404) {
        dbYears[year] = 'none'; // года нет в базе — больше не спрашиваем
        dbg('db year absent', year);
        return;
      }
      if (err || !data || !data.f || typeof data.f != 'object') {
        dbYears[year] = undefined;
        dbFailAt = Date.now(); // база недоступна — не спамим повторами
        dbg('db year fail', year, (err && err.status) || 'no data');
        return;
      }
      delete dbWanted[year];
      dbYears[year] = data.f;
      dbg('db year ok', year, Object.keys(data.f).length);
      dbApply(year);
      // Если после применения файла года остались нерешённые записи этого года —
      // возможно, они в соседних файлах (год КП и год карточки сдвинуты на ±1)
      var open = 0;
      var recheck = {};
      for (var rk in regById) {
        var re = regById[rk];
        if (!re || re.done || re.locked) continue;
        if (re.year == year) {
          open++;
          dbEnsureYear(year - 1);
          dbEnsureYear(year + 1);
        } else if (Math.abs(re.year - year) == 1) {
          // этот файл только что пришёл: перепроверим точный год соседних записей,
          // иначе нулевые записи остаются нерешёнными навсегда (родной рейтинг TMDB)
          recheck[re.year] = 1;
        }
      }
      for (var ry in recheck) dbApply(parseInt(ry, 10));
    });
  }

  // применить файл года к фильмам этого года (и ±1 — год КП бывает сдвинут
  // относительно года карточки) в реестре (и кеше). Точное совпадение года
  // приоритетнее соседнего: если файл года карточки уже ответил этим же
  // названием — соседний год его не перезаписывает. Соседний год подтверждает
  // только позитивный рейтинг («–» из соседнего года не ставим).
  function dbKeys(title, alternate) {
    var keys = [norm(title)];
    if (alternate && norm(alternate) != keys[0]) keys.push(norm(alternate));
    return keys;
  }

  function dbRecord(f, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] && f[keys[i]]) return f[keys[i]];
    }
    return null;
  }

  // Точный год с нулём может быть другим фильмом с тем же названием («Мать»
  // 1990 в базе есть, но без рейтинга, а нужный фильм — 1989 с рейтингом).
  // Пока соседние файлы грузятся, не объявляем «–» и не пишем негативный кеш.
  function dbAdjacent(keys, year) {
    var pending = false;
    var ys = [year - 1, year + 1];
    for (var i = 0; i < ys.length; i++) {
      var y = ys[i];
      if (!y) continue;
      dbEnsureYear(y);
      var f = dbYears[y];
      if (f === 'load') { pending = true; continue; }
      if (!f || f === 'none') continue;
      var rec = dbRecord(f, keys);
      if (rec && rec[0] > 0) return { hit: true, r: rec[0], y: y };
    }
    return pending ? { pending: true } : null;
  }

  function dbApply(year) {
    var f = dbYears[year];
    if (!f || f === 'load') return;
    var n = 0;
    for (var k in regById) {
      var e = regById[k];
      if (!e || !e.year) continue;
      if (e.locked) continue; // рейтинг пришел с самого источника (kp_rating) — не перезаписываем
      var dd = Math.abs(e.year - year);
      if (dd > 1) continue;
      var keys = dbKeys(e.title, e.altTitle);
      var rec = dbRecord(f, keys);
      if (!rec) continue;
      var r = rec[0];
      if (dd > 0) {
        if (!(r > 0)) continue; // соседний год — только позитивный рейтинг
        var fe = dbYears[e.year];
        var exact = fe && fe !== 'load' && fe !== 'none' ? dbRecord(fe, keys) : null;
        if (exact && exact[0] > 0) continue; // точный год с рейтингом приоритетнее
      }
      var finalR = r;
      if (!(r > 0)) {
        // в точном году запись есть, но рейтинг 0 — это может быть другой
        // фильм с тем же названием; позитивный рейтинг соседнего года важнее
        var adj = dbAdjacent(keys, e.year);
        if (adj && adj.hit) finalR = adj.r;
        else if (adj && adj.pending) continue; // ждём соседний файл, «–» не ставим
      }
      if (finalR > 0) { e.r = finalR; e.v = 0; e.done = true; }
      else { e.r = 0; e.done = true; } // в каталоге есть, рейтинга нет — подтверждённое «–»
      var idKey = keyOfId(e.id);
      if (regByKey[idKey]) cacheSet(idKey, { r: finalR, v: 0, t: Date.now() });
      var tKey = keyOfTitle(e.title, e.year);
      if (regByKey[tKey]) cacheSet(tKey, { r: finalR, v: 0, t: Date.now() });
      n++;
    }
    dbg('db apply', year, n);
    if (n) patchCards();
  }

  // синхронный ответ из базы: {hit:true, r:<число>} | null (файла нет/не готов/промах)
  // Год карточки (дата релиза TMDB) и год в каталоге КП (productionYear) бывают
  // сдвинуты на ±1: «Грязные деньги» — 2026 на карточке, 2025 в КП. Suggest такой
  // сдвиг уже принимает (+2 к score за год ±1) — база делает то же: сперва точный
  // год, затем соседние. Пока точный файл грузится — по соседним не гадаем;
  // соседний год отдаёт только позитивный рейтинг.
  function dbSync(title, year, alternate) {
    if (!dbOn() || !year) return null;
    var keys = dbKeys(title, alternate);
    dbEnsureYear(year);
    var f0 = dbYears[year];
    if (f0 === 'load') return null; // точный файл в полёте — ждём его, не гадаем
    if (f0 && f0 !== 'none') {
      var exact = dbRecord(f0, keys);
      if (exact) {
        if (exact[0] > 0) return { hit: true, r: exact[0] };
        // в точном году запись с нулём: сначала ищем рейтинг в соседних годах
        var near = dbAdjacent(keys, year);
        if (near && near.hit) return near;
        if (near && near.pending) return { pending: true };
        return { hit: true, r: 0 };
      }
    }
    var adj = dbAdjacent(keys, year);
    if (adj && adj.hit) return adj;
    if (adj && adj.pending) return { pending: true };
    return null;
  }

  /* ================= хук ответов (до отрисовки) ================= */

  function onSecuses(e) {
    try {
      if (!enabled()) return;
      var url = (e.params && e.params.url || '') + '';
      var tmdbUrl = /api\.themoviedb\.org|tmdb\./i.test(url);
      if (!tmdbUrl) {
        // ответ НЕ из TMDB: берём только если это очень похоже на TMDB-список
        // (пользовательский прокси в настройках Lampa может менять домен)
        var d0 = e.data;
        if (!(d0 && Array.isArray(d0.results) && d0.results.length && isPatchable(d0.results[0]))) return;
      }
      if (/kinopoisk|poiskkino/i.test(url)) return;

      var data = e.data;
      if (!data || typeof data != 'object') return;

      var items = [];
      if (Array.isArray(data.results)) {
        data.results.forEach(function (it) { if (isPatchable(it)) items.push(it); });
      } else if (data.id && (data.title || data.name) && !Array.isArray(data.results)) {
        if (field(KEY.in_full, false) && (data.overview || data.poster_path)) {
          if (fullMarks) fullMarks.add(data); // страница фильма: включить нативный бейдж «KP»
          items.push(data);
        }
      }
      if (!items.length) return;

      items.forEach(function (item) {
        var title = titleOf(item);
        var year = yearOf(item);
        var en = regEntry(item.id, title, year, alternateTitle(item));
        var key = keyOfId(item.id);
        if (regByKey[key] != en) regByKey[key] = en;
        // «Цифровые релизы» CUB присылают KP-рейтинг прямо в данных — не ищем повторно
        var sr = sourceRating(item);
        if (sr > 0) {
          applySourceRating(en, item, sr);
          cacheSet(key, { r: sr, v: 0, t: Date.now() });
          dbg('source kp_rating', key, sr);
          return;
        }
        // общая база по годам: мгновенный ответ без запроса к Кинопоиску
        var db = null;
        try { db = dbSync(title, year, alternateTitle(item)); } catch (e) { dbg('db sync err', (e && e.message) || e); }
        if (db && db.pending) return; // ждём соседний год — не пишем негативный кеш
        if (db && db.hit) {
          en.r = db.r; en.v = 0; en.done = true;
          applyItem(item, db.r);
          cacheSet(key, { r: db.r, v: 0, t: Date.now() });
          return;
        }
        var c = cacheGet(key);
        if (!c) {
          // нет по id — проверяем локальный кеш по названию и году
          var tkey = keyOfTitle(title, year);
          var ct = cacheGet(tkey);
          if (ct) {
            // переносим под id-ключ, чтобы дальше работали периодические обновления
            cacheSet(key, { r: ct.r, v: ct.v || 0, t: ct.t || Date.now() });
            c = ct;
          }
        }
        if (c) {
          en.r = c.r; en.v = c.v || 0; en.done = true;
          applyItem(item, c.r);
          // периодическое обновление: запись старше REFRESH_AFTER — тихо перезапросить
          if (c.r > 0 && c.t && Date.now() - c.t > REFRESH_AFTER * 1000) {
            fetchAndStore(searchItem(item, title), key);
          }
        } else {
          // карточки без кеша: фоновый поиск; когда придёт ответ — допатчим DOM
          lookup(searchItem(item, title), key);
        }
      });
    } catch (err) {
      // ничего не ломаем
    }
  }

  /* ================= цвета (палитра Кинопоиска) ================= */

  var KP_GREEN = '#3cbb5f'; // зелёный Кинопоиска
  var KP_GRAY = '#cfcfcf';  // светло-серый (поднял яркость: прежний #9e9e9e был плохо различим)
  var KP_NORATING = '–';    // символ «нет рейтинга Кинопоиска»

  function colorsOn() { return field(KEY.colors, true); }

  // красит бейдж по его тексту: 7+ зелёный, ниже — серый
  function colorize(el) {
    try {
      if (el.classList) {
        if (!colorsOn()) {
          el.classList.remove('kpr-v-green', 'kpr-v-gray');
          return;
        }
        var v = parseFloat(((el.innerText || el.textContent || '') + '').replace(',', '.'));
        if (isNaN(v) || v <= 0) return;
        var cls = v >= 7 ? 'kpr-v-green' : 'kpr-v-gray';
        if (el.classList.contains(cls)) return;
        el.classList.remove('kpr-v-green', 'kpr-v-gray');
        el.classList.add(cls);
      }
    } catch (e) {}
  }

  function isBadge(el) {
    var cn = ' ' + (el.className || '') + ' ';
    return cn.indexOf(' card__vote') >= 0 || cn.indexOf(' full-start__rate') >= 0;
  }

  /* ================= допатча DOM ================= */

  function fmtRating(r) {
    var v = Math.round(r * 10) / 10;
    return v >= 10 ? '10' : v.toFixed(1); // как штатный шаблон: cap 10, одна десятая
  }

  // бейдж, заполненный нами рейтингом Кинопоиска (data-kpr): окрашиваем только такие —
  // исходные числа TMDB на непатченных карточках остаются в родном цвете
  function kprMarked(el) {
    try { return !!(el.getAttribute && el.getAttribute('data-kpr') == '1'); } catch (e) { return false; }
  }

  // данные карточки: сперва card_data (клиент кладёт туда объект фильма —
  // у сериалов .card__title в DOM пуст, клиент пишет только data.title),
  // затем DOM (.card__title + .card__age). Возвращает {title, year, id} | null.
  function cardInfo(card) {
    try {
      var d = card.card_data;
      if (d && typeof d == 'object') {
        var t = d.title || d.name || d.original_title || d.original_name || '';
        var y = parseInt(((d.release_date || d.first_air_date || d.year || '') + '').slice(0, 4), 10) || 0;
        if (t) return { title: (t + '').trim(), year: y, id: d.id, originalTitle: alternateTitle(d), kpRating: sourceRating(d), data: d };
      }
    } catch (e) {}
    try {
      var tEl = card.querySelector('.card__title');
      var t = tEl ? (tEl.textContent || '').trim() : '';
      if (!t) return null;
      var aEl = card.querySelector('.card__age');
      var y = parseInt((aEl && aEl.textContent || '0').replace(/\D/g, ''), 10) || 0;
      return { title: t, year: y, id: null };
    } catch (e) { return null; }
  }

  // сопоставить карточку с фильмом реестра: название и год из cardInfo()
  function resolveCard(card) {
    try {
      var info = cardInfo(card);
      if (!info) return null;
      var title = norm(info.title);
      if (!title) return null;
      var list = regByTitle[title];
      if (!list || !list.length) return null;
      var year = info.year || 0;
      if (year) {
        var same = [];
        for (var i = 0; i < list.length; i++) if (list[i].year == year) same.push(list[i]);
        if (same.length == 1) return same[0];
        if (same.length > 1) return null; // неоднозначно — не трогаем
      }
      return list.length == 1 ? list[0] : null;
    } catch (e) { return null; }
  }

  // допатчить уже отрисованную карточку: текст бейджа + цвет;
  // если бейджа нет (у фильма не было рейтинга TMDB) — создаём его сами,
  // ровно как нативный рендер: <div class="card__vote"> внутри .card__view.
  // Если фильм в Кинопоиске не найден — вместо рейтинга TMDB показываем символ «–».
  function patchCard(card) {
    try {
      var badge = card.querySelector('.card__view .card__vote') || card.querySelector('.card__vote');
      var en = resolveCard(card);
      if (en && en.r > 0) {
        var txt = fmtRating(en.r);
        if (!badge) {
          var view = card.querySelector('.card__view');
          if (!view) return false;
          badge = document.createElement('div');
          badge.classList.add('card__vote');
          badge.innerText = txt;
          try { badge.setAttribute('data-kpr', '1'); } catch (e) {}
          view.appendChild(badge);
          colorize(badge);
          return true;
        }
        if ((badge.innerText || badge.textContent) != txt) {
          badge.innerText = txt;
          badge.classList.remove('kpr-v-green', 'kpr-v-gray');
        }
        try { badge.setAttribute('data-kpr', '1'); } catch (e) {}
        colorize(badge);
        return true;
      }
      if (en && en.done) {
        // поиск завершён, рейтинга Кинопоиска нет — символ вместо рейтинга TMDB.
        // Если TMDB-рейтинга не было вовсе, родного бейджа нет: создаём его сами,
        // иначе карточка остаётся вообще без единого символа рейтинга.
        if (!badge) {
          var view = card.querySelector('.card__view');
          if (!view) return false;
          badge = document.createElement('div');
          badge.classList.add('card__vote');
          badge.innerText = KP_NORATING;
          try { badge.setAttribute('data-kpr', '1'); } catch (e) {}
          view.appendChild(badge);
          return false;
        }
        if ((badge.innerText || badge.textContent) != KP_NORATING) {
          badge.innerText = KP_NORATING;
          badge.classList.remove('kpr-v-green', 'kpr-v-gray');
        }
        try { badge.setAttribute('data-kpr', '1'); } catch (e) {}
        return false;
      }
      // карточка не сматчилась или ответ ещё в пути: на бейдже число TMDB —
      // текст не трогаем и НЕ окрашиваем (цвет — только рейтингу Кинопоиска)
      return false;
    } catch (e) { return false; }
  }

  // пройти по всем карточкам страницы и допатчить те, чей рейтинг уже известен
  function patchCards() {
    try {
      if (typeof document == 'undefined' || !document.body) return;
      var cards = document.querySelectorAll('.card');
      for (var i = 0; i < cards.length; i++) patchCard(cards[i]);
    } catch (e) {}
  }

  /* ================= MutationObserver ================= */

  function scanNode(node) {
    if (!node || node.nodeType !== 1) return;

    // новые карточки: патчим бейдж, если рейтинг известен; иначе ищем по названию
    var cls = ' ' + (node.className || '') + ' ';
    if (cls.indexOf(' card ') >= 0) {
      scanCard(node);
    } else {
      // контейнер с карточками внутри: экраны вроде «Избранного» клиент строит
      // синхронно и вставляет одним узлом — карточки в мутации по отдельности
      // не попадают, обходим вложенные сами
      var nested = [];
      try { nested = node.querySelectorAll('.card'); } catch (e) {}
      for (var k = 0; k < nested.length; k++) scanCard(nested[k]);
    }

    // красим только бейджи, которые сами заполнили рейтингом Кинопоиска
    // (data-kpr): исходные числа TMDB остаются в родном цвете
    if (isBadge(node) && kprMarked(node)) colorize(node);
    var inner = [];
    try { inner = node.querySelectorAll('.card__vote, .full-start__rate'); } catch (e) {}
    for (var i = 0; i < inner.length; i++) if (kprMarked(inner[i])) colorize(inner[i]);
  }

  // обработать одну карточку: допатчить бейдж, если рейтинг известен;
  // если карточки нет в реестре — найти по названию и году (card_data либо DOM),
  // дать мгновенный ответ из базы по годам или запустить поиск в Кинопоиске
  function scanCard(card) {
    try {
      patchCard(card);
      var en = resolveCard(card);
      if (en) {
        var sr0 = sourceRating(card.card_data);
        if (sr0 > 0 && !(en.r > 0)) {
          en.r = sr0; en.v = 0; en.done = true; en.locked = true;
          patchCard(card);
        }
        return;
      }
      // карточка не из реестра (клиент отдал список из своего кеша — например,
      // «Избранное» — без request_secuses): ищем сами
      var info = cardInfo(card);
      if (!info || !info.title) return;
      var title = info.title;
      var year = info.year;
      var hasId = info.id !== null && info.id !== undefined && info.id !== '';
      var idKey = hasId ? keyOfId(info.id) : null;
      var key = keyOfTitle(title, year);
      if (regByKey[key] || (idKey && regByKey[idKey])) return;
      var c = idKey ? cacheGet(idKey) : null;
      if (!c) c = cacheGet(key);
      var e2 = regEntry(hasId ? info.id : 'dom:' + key, title, year, info.originalTitle);
      regByKey[key] = e2;
      if (idKey) regByKey[idKey] = e2;
      if (info.kpRating > 0) {
        e2.r = info.kpRating; e2.v = 0; e2.done = true; e2.locked = true;
        cacheSet(key, { r: info.kpRating, v: 0, t: Date.now() });
        if (idKey) cacheSet(idKey, { r: info.kpRating, v: 0, t: Date.now() });
        patchCard(card);
        return;
      }
      // база по годам: мгновенный ответ без запроса к Кинопоиску
      var db = null;
      try { db = dbSync(title, year, info.originalTitle); } catch (er) { dbg('db sync err', (er && er.message) || er); }
      if (db && db.pending) return; // ждём соседний год — не ставим «–»
      if (db && db.hit) {
        e2.r = db.r; e2.v = 0; e2.done = true;
        cacheSet(key, { r: db.r, v: 0, t: Date.now() });
        if (idKey) cacheSet(idKey, { r: db.r, v: 0, t: Date.now() });
        patchCard(card);
      } else if (c) {
        e2.r = c.r; e2.v = c.v || 0; e2.done = true;
        patchCard(card);
      } else {
        lookup(searchItem({ id: hasId ? info.id : 'dom:' + key, original_title: info.originalTitle, title: title, year: year }, title), idKey || key);
      }
    } catch (e) {}
  }

  function injectCss() {
    if (typeof document == 'undefined' || !document.head) return;
    try {
      var st = document.createElement('style');
      st.textContent = '.kpr-v-green{color:' + KP_GREEN + ' !important}' +
        '.kpr-v-gray{color:' + KP_GRAY + ' !important}';
      document.head.appendChild(st);
    } catch (e) {}
  }

  function watchDom() {
    if (typeof MutationObserver != 'function' || typeof document == 'undefined' || !document.body) return;
    try {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var add = muts[i].addedNodes;
          for (var j = 0; j < add.length; j++) scanNode(add[j]);
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
      scanNode(document.body); // уже отрисованные бейджи
    } catch (e) {}
  }

  /* ================= настройки ================= */

  function settings() {
    var S = Lampa() && Lampa().SettingsApi;
    if (!S || typeof S.addComponent != 'function' || typeof S.addParam != 'function') return;

    var domains = [SRC.kp, SRC.kpu, SRC.kpd];
    var choices = {};
    domains.forEach(function (domain) { choices[domain] = domain; });
    // В старом меню Lampa сохраняла индекс пункта вместо имени источника.
    var st = storage();
    if (st && st.get && st.set) {
      var previous = st.get(KEY.source, SRC.kp);
      if (/^[012]$/.test(String(previous))) st.set(KEY.source, domains[previous]);
    }

    function resetApiState() { paused = false; warned = false; pausedUntil = 0; }

    S.addComponent({
      component: 'kpr',
      icon: '<svg width="39" height="39" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="9" stroke="white" stroke-width="2"/><path d="M10 8.5v7l5.5-3.5L10 8.5z" fill="white"/></svg>',
      name: 'Кинопоиск',
      after: 'tmdb'
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.source, type: 'select', values: choices, 'default': SRC.kp },
      field: { name: 'Источник API' },
      onChange: resetApiState
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.key, type: 'input', values: '', 'default': '' },
      field: { name: 'API-ключ (не нужен для kinopoisk.ru)' },
      onChange: resetApiState
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.replace, type: 'trigger', 'default': true },
      field: { name: 'Заменять рейтинг TMDB' }
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.in_full, type: 'trigger', 'default': false },
      field: { name: 'Также на странице фильма (если нет другого плагина рейтингов)' }
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.colors, type: 'trigger', 'default': true },
      field: { name: 'Цвета Кинопоиска (7+ зелёный, ниже — серый)' }
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.snapshot, type: 'trigger', 'default': true },
      field: { name: 'Общая база рейтингов по годам (GitHub)' }
    });

    S.addParam({
      component: 'kpr',
      param: { name: KEY.debug, type: 'trigger', 'default': false },
      field: { name: 'Отладка (лог в консоль)' }
    });

    S.addParam({
      component: 'kpr',
      param: { type: 'button' },
      field: { name: 'Очистить кеш рейтингов' },
      onChange: function () {
        try {
          var kill = [];
          for (var i = 0; i < global.localStorage.length; i++) {
            var k = global.localStorage.key(i);
            if (k && k.indexOf(CACHE_PREFIX) == 0) kill.push(k);
          }
          kill.forEach(function (k) { global.localStorage.removeItem(k); });
          try { Lampa().Noty.show('Кеш Кинопоиска очищен: ' + kill.length); } catch (e) {}
        } catch (e) {}
      }
    });
  }

  /* ================= манифест ================= */

  function manifest() {
    try {
      if (global.Lampa && global.Lampa.Manifest) {
        global.Lampa.Manifest.plugins = {
          type: 'rating',
          version: VERSION,
          name: 'Кинопоиск рейтинг',
          description: 'Заменяет рейтинг TMDB на карточках рейтингом Кинопоиска',
          author: 'Hermes'
        };
      }
    } catch (e) {}
  }

  /* ================= запуск ================= */

  // v1.7: kpr13_*, v1.8: kpr14_* (ключи без ё), v1.8.6: kpr15_* (прочерки
  // от нуля точного года), v1.8.7: kpr16_*, v1.8.8: kpr17_*, v1.8.9: kpr18_* — вычищаем полностью
  function purgeLegacy() {
    try {
      var kill = [];
      for (var i = 0; i < global.localStorage.length; i++) {
        var k = global.localStorage.key(i);
        if (k && (k.indexOf('kpr13_') == 0 || k.indexOf('kpr14_') == 0 || k.indexOf('kpr15_') == 0 || k.indexOf('kpr16_') == 0 || k.indexOf('kpr17_') == 0 || k.indexOf('kpr18_') == 0)) kill.push(k);
      }
      kill.forEach(function (k) { global.localStorage.removeItem(k); });
      if (kill.length) dbg('legacy purged:', kill.length);
    } catch (e) {}
  }

  function init() {
    if (!global.Lampa || !global.Lampa.Listener) return;
    manifest();
    try { purgeLegacy(); } catch (e) {}
    try { settings(); } catch (e) {}
    global.Lampa.Listener.follow('request_secuses', onSecuses);
    try {
      if (typeof document != 'undefined') {
        injectCss();
        if (document.body) watchDom();
        else {
          var t2 = setInterval(function () {
            if (document.body) { clearInterval(t2); watchDom(); }
          }, 500);
          setTimeout(function () { clearInterval(t2); }, 30000);
        }
      }
    } catch (e) {}
    try { console.log('KP-Rating plugin', VERSION, 'loaded'); } catch (e) {}
  }

  if (global.Lampa && global.Lampa.Listener) init();
  else {
    var t = setInterval(function () {
      if (global.Lampa && global.Lampa.Listener) {
        clearInterval(t);
        init();
      }
    }, 300);
    setTimeout(function () { clearInterval(t); }, 30000);
  }
})(window);
