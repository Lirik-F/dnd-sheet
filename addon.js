// Дополнение: отмена действий, откат уровня, подтверждение удаления.
// Подключать ПОСЛЕ основного скрипта, перед </body>.
(() => {
  const $ = (id) => document.getElementById(id);
  const copy = (x) => JSON.parse(JSON.stringify(x));

  /* ---------- Отмена последнего действия ---------- */
  const LIMIT = 50;
  const stack = [];
  const snap = () => JSON.stringify({
    characters: state.characters,
    customColors: state.customColors,
    activeCharId: state.activeCharId
  });
  // Высота полей, раскрытие строк и история уровней сами по себе не считаются действием
  const keyOf = (s) => {
    const d = JSON.parse(s);
    return JSON.stringify([d.characters, d.customColors],
      (k, v) => ['boxHeights', 'expanded', 'levelHistory'].includes(k) ? undefined : v);
  };
  let last = snap(), lastField = null, lastTime = 0;

  const originalSave = saveState;
  saveState = function () {
    const now = snap();
    if (keyOf(now) !== keyOf(last)) {
      const el = document.activeElement;
      const field = el && el.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=file])') ? el : null;
      // Непрерывный набор в одном поле отменяется за один раз
      if (!(field && field === lastField && Date.now() - lastTime < 1000)) {
        stack.push(last);
        if (stack.length > LIMIT) stack.shift();
      }
      lastField = field;
      lastTime = Date.now();
    }
    last = now;
    originalSave();
  };

  function undo() {
    document.activeElement?.blur();
    if (!stack.length) return showToast('Отмена', 'Отменять нечего.');
    const data = JSON.parse(stack.pop());
    data.characters.forEach(c => {
      const cur = state.characters.find(x => x.id === c.id);
      if (cur) c.boxHeights = cur.boxHeights;
    });
    Object.assign(state, data);
    last = snap();
    lastField = null;
    originalSave();
    renderAll();
    showToast('Отмена', 'Последнее действие отменено.');
  }

  /* ---------- Окно подтверждения ---------- */
  document.body.insertAdjacentHTML('beforeend', `
    <div id="confirmModal" class="fixed inset-0 z-50 hidden bg-black/70 backdrop-blur-sm flex items-center justify-center p-3">
      <div class="bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-2xl max-w-md w-full shadow-2xl p-4 space-y-3">
        <h3 id="cf_title" class="font-serif font-bold text-sm text-amber-600 dark:text-gold-400"></h3>
        <p id="cf_text" class="text-sm"></p>
        <div class="flex flex-wrap justify-end gap-2">
          <button type="button" id="cf_cancel" data-close="confirmModal" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-obsidian-700 text-xs"></button>
          <button type="button" id="cf_ok" class="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold text-xs"></button>
        </div>
      </div>
    </div>`);
  function ask(title, text, okLabel, cancelLabel, onOk) {
    $('cf_title').textContent = title;
    $('cf_text').textContent = text;
    $('cf_ok').textContent = okLabel;
    $('cf_cancel').textContent = cancelLabel;
    $('cf_ok').onclick = () => { $('confirmModal').classList.add('hidden'); onOk(); };
    $('confirmModal').classList.remove('hidden');
    $('cf_cancel').focus();
  }

  /* ---------- Подтверждение удаления ---------- */
  let deleteConfirmed = false;
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#btnDeleteChar') || deleteConfirmed) return;
    if (state.characters.length <= 1) return; // сработает ваше сообщение «Нельзя удалить»
    e.stopImmediatePropagation();
    ask('Удалить персонажа?', `Лист «${curChar().name || 'Без имени'}» будет удалён.`,
      'Подтвердить удаление', 'Отменить удаление', () => {
        deleteConfirmed = true;
        $('btnDeleteChar').click();
        deleteConfirmed = false;
      });
  }, true);

  /* ---------- Откат уровня ---------- */
  let before = null;
  document.addEventListener('click', (e) => {
    if (e.target.closest('#btnLuConfirm')) before = copy(curChar());
  }, true);
  // Этот обработчик выполняется после вашего: запоминаем, что изменил уровень
  $('btnLuConfirm').addEventListener('click', () => {
    const ch = curChar();
    if (!before || ch.level <= before.level) return;
    const after = copy(ch);
    delete before.levelHistory;
    delete after.levelHistory;
    delete before.portrait;
    delete after.portrait;
    ch.levelHistory = [...(ch.levelHistory || []), { before, after }];
    saveState();
  });

  // Возвращает только то, что изменил уровень: более поздние правки сохраняются
  function revert(ch, { before: b, after: a }) {
    const missed = [];
    const diff = (k) => (a[k] || 0) - (b[k] || 0);
    ['initiativeBonus', 'passivePerceptionBonus'].forEach(k => ch[k] = (ch[k] || 0) - diff(k));
    ch.hpMax = Math.max(1, ch.hpMax - diff('hpMax'));
    ch.hpCurrent = Math.max(0, Math.min(ch.hpMax, ch.hpCurrent - diff('hpCurrent')));
    Object.keys(a.abilities).forEach(k => ch.abilities[k] -= a.abilities[k] - b.abilities[k]);
    ['saveProf', 'skillProf'].forEach(g => Object.keys(a[g]).forEach(k => {
      if (a[g][k] !== b[g][k]) ch[g][k] = b[g][k] || 0;
    }));
    if (a.subclass !== b.subclass) ch.subclass = b.subclass;
    if (a.speed !== b.speed) {
      const d = parseInt(a.speed, 10) - parseInt(b.speed, 10);
      ch.speed = String(ch.speed).replace(/\d+/, n => Number(n) - d);
    }
    ['classFeatures', 'proficiencies'].forEach(k => {
      const added = a[k].slice(b[k].length);
      if (!added) return;
      const i = ch[k].lastIndexOf(added);
      if (i < 0) missed.push(k === 'classFeatures' ? 'умения' : 'владения');
      else ch[k] = ch[k].slice(0, i) + ch[k].slice(i + added.length);
    });
    const newIds = (x, y) => y.filter(n => !x.some(o => o.id === n.id)).map(n => n.id);
    const drop = (list, ids) => list.filter(n => !ids.includes(n.id));
    ch.attacks = drop(ch.attacks, newIds(b.attacks, a.attacks));
    ch.armor.extraSources = drop(ch.armor.extraSources || [], newIds(b.armor.extraSources || [], a.armor.extraSources || []));
    ch.counters = drop(ch.counters, newIds(b.counters, a.counters));
    ch.counters.forEach(c => {
      const o = b.counters.find(x => x.id === c.id), n = a.counters.find(x => x.id === c.id);
      if (o && n) { c.max -= n.max - o.max; c.used = Math.min(c.used, c.max); }
    });
    ch.spellSlots.forEach((s, i) => {
      if (a.spellSlots[i].max !== b.spellSlots[i].max) s.max = b.spellSlots[i].max;
      s.used = Math.min(s.used, s.max);
    });
    ch.feats = ch.feats.filter(f => b.feats.includes(f) || !a.feats.includes(f));
    return missed;
  }

  // Для уровней, взятых до установки дополнения: только то, что вычисляется по таблицам
  function revertByTables(ch) {
    const lvl = ch.level, prev = lvl - 1, cls = CLASSES_DATA[ch.className];
    const die = parseInt(String(ch.hitDieType).slice(1), 10) || 8;
    const hp = Math.max(1, Math.floor(die / 2) + 1 + modOf(ch.abilities.con));
    ch.hpMax = Math.max(1, ch.hpMax - hp - (hasFeat(ch, 'tough') ? 2 : 0));
    ch.hpCurrent = Math.min(ch.hpCurrent, ch.hpMax);
    ch.classFeatures = ch.classFeatures.replace(new RegExp(`\\n*=== Уровень ${lvl} ===[\\s\\S]*?(?=\\n\\n===|\\n\\n•|$)`), '');
    if (!cls) return;
    if (cls.subclassLevel === lvl) ch.subclass = '';
    const table = { full: FULL_CASTER_SLOTS, half: HALF_CASTER_SLOTS, artificer: ARTIFICER_SLOTS }[cls.caster];
    if (table) ch.spellSlots.forEach((s, i) => { s.max = table[prev][i]; s.used = Math.min(s.used, s.max); });
    const old = cls.resources(prev);
    cls.resources(lvl).forEach(r => {
      const c = ch.counters.find(x => x.name === r.name);
      const o = old.find(x => x.name === r.name);
      if (!c) return;
      if (!o) ch.counters = ch.counters.filter(x => x !== c);
      else if (r.name !== 'Вдохновение барда') { c.max = o.max; c.used = Math.min(c.used, c.max); }
    });
  }

  function levelDown() {
    const ch = curChar();
    if (ch.level <= 1) return showToast('Минимум', 'Уровень уже 1.', 'error');
    const hist = ch.levelHistory || [];
    const i = hist.map(r => r.after.level).lastIndexOf(ch.level);
    const note = i < 0 ? ' Записи об этом уровне нет: хиты убавятся по среднему, а характеристики и черты нужно поправить вручную.' : '';
    ask('Откатить уровень?', `${ch.level} → ${ch.level - 1}.${note}`, 'Подтвердить откат', 'Отменить откат', () => {
      let missed = [];
      if (i < 0) revertByTables(ch);
      else missed = revert(ch, hist.splice(i, 1)[0]);
      ch.level -= 1;
      ch.hitDiceTotal = ch.level;
      ch.hitDiceSpent = Math.min(ch.hitDiceSpent || 0, ch.level);
      saveState();
      renderAll();
      showToast(`Уровень ${ch.level}`, missed.length ? `Проверьте вручную: ${missed.join(', ')} (текст был изменён).` : 'Уровень откачен.');
    });
  }

  /* ---------- Кнопки и клавиши ---------- */
  const cls = 'rounded-lg border border-slate-300 dark:border-obsidian-700 bg-white dark:bg-obsidian-800 hover:border-gold-500 text-xs px-2.5 py-1.5 transition';
  $('btnLevelUp').insertAdjacentHTML('beforebegin', `<button type="button" id="btnUndo" title="Отменить последнее действие (Ctrl+Z)" class="${cls}">↶ Отменить</button>`);
  $('btnLevelUp').insertAdjacentHTML('afterend', `<button type="button" id="btnLevelDown" title="Откатить на 1 уровень назад" class="${cls}">▼ Уровень</button>`);
  $('btnUndo').addEventListener('click', undo);
  $('btnLevelDown').addEventListener('click', levelDown);

  document.addEventListener('keydown', (e) => {
    const modal = document.querySelector('[id$="Modal"]:not(.hidden)');
    if (e.key === 'Escape') $('confirmModal').classList.add('hidden');
    // e.code работает и в русской раскладке
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyZ') return;
    // В окнах, поиске и формулах остаётся обычная отмена браузера
    if (modal || e.target.closest('#diceTray, #spellSearch, #dmgHealAmount')) return;
    e.preventDefault();
    undo();
  });
})();
