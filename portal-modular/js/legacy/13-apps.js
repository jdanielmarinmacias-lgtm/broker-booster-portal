(function () {
  'use strict';

  /* Apps fijas del portal. Las apps nuevas se guardan en db.externalApps y se
   * sincronizan como una colección más. El icono se sube al Storage y solo se
   * guarda su URL, nunca el archivo embebido. */
  var BUILTIN_APPS = [
    {
      id: 'vertice',
      name: 'Vértice',
      description: 'Videoconferencias seguras con agenda, salas protegidas por contraseña, lobby de acceso y minutas automáticas con IA.',
      url: 'https://sumitims.base44.app',
      icon: 'fa-video',
      tag: 'Base44',
      note: 'Los anfitriones inician sesión con su cuenta de Base44. Los invitados entran con la liga y la contraseña de la sala, sin crear cuenta.'
    }
  ];

  var ADMIN_ROLES = ['admin', 'gm', 'desarrollador', 'editor'];
  var DELETE_ROLES = ['gm'];
  /* Campos que un override de app fija puede reemplazar. */
  var CAMPOS_OVERRIDE = ['name', 'description', 'url', 'tag', 'iconUrl', 'icon', 'note'];
  var iconPreviewUrl = '';
  var editIconPreviewUrl = '';
  var editingId = '';
  var saving = false;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function normalizeUrl(raw) {
    var value = String(raw || '').trim();
    if (!value) return '';
    if (/^\/\//.test(value)) value = 'https:' + value;
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = 'https://' + value;
    try {
      var url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.href;
    } catch (e) { return ''; }
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); }
    catch (e) { return String(url || ''); }
  }

  function rolActual() {
    try {
      return String((typeof currentUser !== 'undefined' && currentUser && currentUser.role) || '').toLowerCase();
    } catch (e) { return ''; }
  }

  function canManageApps() {
    return ADMIN_ROLES.indexOf(rolActual()) >= 0;
  }

  function canDeleteApps() {
    return DELETE_ROLES.indexOf(rolActual()) >= 0;
  }

  function customApps() {
    try {
      if (typeof db === 'undefined' || !db || !Array.isArray(db.externalApps)) return [];
      return db.externalApps;
    } catch (e) { return []; }
  }

  function ensureCustomApps() {
    if (typeof db === 'undefined' || !db) {
      throw new Error('La base de datos todavía no está lista. Recarga la página e inténtalo de nuevo.');
    }
    if (!Array.isArray(db.externalApps)) db.externalApps = [];
    return db.externalApps;
  }

  function guardar() {
    if (typeof saveDB === 'function') saveDB();
    else if (typeof window.saveDB === 'function') window.saveDB();
  }

  function sincronizar() {
    try {
      if (window.BackendSync && typeof window.BackendSync.pushCollectionsImmediate === 'function') {
        window.BackendSync.pushCollectionsImmediate(['externalApps']);
      }
    } catch (e) { /* el guardado local ya quedó; sync lo reintenta */ }
  }

  function aviso(mensaje, tipo) {
    if (window.showToast) window.showToast(mensaje, tipo || 'success');
  }

  function overrideMap() {
    var map = {};
    customApps().forEach(function (app) {
      if (app && app.overrideOf) map[String(app.overrideOf)] = app;
    });
    return map;
  }

  function camposOverride(ov) {
    var out = {};
    CAMPOS_OVERRIDE.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(ov, k)) out[k] = ov[k];
    });
    return out;
  }

  function getApps() {
    var overrides = overrideMap();
    var apps = [];
    BUILTIN_APPS.forEach(function (base) {
      var override = overrides[String(base.id)];
      if (override && override.removed) return;
      apps.push(override ? Object.assign({}, base, camposOverride(override)) : Object.assign({}, base));
    });
    customApps().forEach(function (app) {
      if (!app || app.overrideOf || !app.name || !app.url || app.removed) return;
      var url = normalizeUrl(app.url);
      if (!url) return;
      apps.push(Object.assign({}, app, { url: url, custom: true }));
    });
    return apps;
  }

  function card(app, manage, puedeBorrar) {
    var tag = app.tag ? '<span class="apps-tag">' + esc(app.tag) + '</span>' : '';
    var note = app.note ? '<p class="apps-note">' + esc(app.note) + '</p>' : '';
    var description = app.description ? '<p class="apps-description">' + esc(app.description) + '</p>' : '';
    var icon = app.iconUrl
      ? '<span class="apps-icon apps-icon-photo" aria-hidden="true"><img src="' + esc(app.iconUrl) + '" alt="" loading="lazy"></span>'
      : '<span class="apps-icon" aria-hidden="true"><i class="fas ' + esc(app.icon || 'fa-cube') + '"></i></span>';
    var edit = manage
      ? '<button type="button" class="apps-edit" data-apps-edit="' + esc(app.id) + '" aria-label="Editar ' + esc(app.name) + '"><i class="fas fa-pen" aria-hidden="true"></i> Editar</button>'
      : '';
    var del = puedeBorrar
      ? '<button type="button" class="apps-del" data-apps-del="' + esc(app.id) + '" aria-label="Borrar ' + esc(app.name) + '"><i class="fas fa-trash" aria-hidden="true"></i> Borrar</button>'
      : '';
    return '<article class="apps-card" data-app-id="' + esc(app.id) + '">'
      + '<div class="apps-card-top">' + icon + tag + '</div>'
      + '<h2>' + esc(app.name) + '</h2>'
      + description
      + note
      + '<div class="apps-card-foot"><span class="apps-domain">' + esc(hostOf(app.url)) + '</span>'
      + '<div class="apps-card-actions">' + edit + del
      + '<a class="apps-open" href="' + esc(normalizeUrl(app.url) || '#') + '" target="_blank" rel="noopener noreferrer" aria-label="Abrir ' + esc(app.name) + ' en otra pestaña">'
      + 'Abrir app <i class="fas fa-up-right-from-square"></i></a></div></div>'
      + '</article>';
  }

  function formHtml() {
    return '<div id="apps-form-wrap" class="apps-form-wrap" hidden>'
      + '<form id="apps-form" class="apps-form" novalidate autocomplete="off">'
      + '<div class="apps-form-head"><div><p class="apps-eyebrow">NUEVA APP</p><h2>Agregar app</h2></div>'
      + '<button type="button" class="apps-btn apps-btn-ghost" data-apps-cancel>Cancelar</button></div>'
      + '<div class="apps-form-grid">'
      + '<label class="apps-field">Nombre<input id="apps-name" type="text" maxlength="60" placeholder="Ej. Portal de proveedores" required></label>'
      + '<label class="apps-field">URL<input id="apps-url" type="url" maxlength="500" placeholder="https://..." required></label>'
      + '</div>'
      + '<label class="apps-field">Descripción<textarea id="apps-description" rows="3" maxlength="240" placeholder="Para qué sirve y quién la usa." required></textarea></label>'
      + '<div class="apps-form-row">'
      + '<label class="apps-field">Etiqueta <span class="apps-optional">opcional</span><input id="apps-tag" type="text" maxlength="20" placeholder="Ej. Finanzas"></label>'
      + '<label class="apps-field">Icono <span class="apps-optional">opcional</span><input id="apps-icon-file" type="file" accept="image/png,image/jpeg,image/webp"><span class="apps-hint">PNG, JPG o WebP · máximo 5 MB</span></label>'
      + '</div>'
      + '<div class="apps-icon-row"><div id="apps-icon-preview" class="apps-icon apps-icon-preview" aria-hidden="true"><i class="fas fa-cube"></i></div>'
      + '<p class="apps-hint">Si no subes una imagen se usa un icono genérico. La imagen se sube al almacenamiento del portal y se guarda solo su URL.</p></div>'
      + '<p id="apps-form-error" class="apps-form-error" role="alert" hidden></p>'
      + '<div class="apps-form-actions"><button type="button" class="apps-btn apps-btn-ghost" data-apps-cancel>Cancelar</button>'
      + '<button id="apps-save" type="submit" class="apps-btn apps-btn-primary">Guardar app</button></div>'
      + '</form></div>';
  }

  function editFormHtml() {
    return '<div id="apps-edit-wrap" class="apps-form-wrap" hidden>'
      + '<form id="apps-edit-form" class="apps-form" novalidate autocomplete="off">'
      + '<div class="apps-form-head"><div><p class="apps-eyebrow">EDITAR APP</p><h2 id="apps-edit-title">Editar app</h2></div>'
      + '<button type="button" class="apps-btn apps-btn-ghost" data-apps-edit-cancel>Cancelar</button></div>'
      + '<div class="apps-form-grid">'
      + '<label class="apps-field">Nombre<input id="apps-edit-name" type="text" maxlength="60" placeholder="Ej. Portal de proveedores" required></label>'
      + '<label class="apps-field">URL<input id="apps-edit-url" type="url" maxlength="500" placeholder="https://..." required></label>'
      + '</div>'
      + '<label class="apps-field">Descripción<textarea id="apps-edit-description" rows="3" maxlength="240" placeholder="Para qué sirve y quién la usa." required></textarea></label>'
      + '<div class="apps-form-row">'
      + '<label class="apps-field">Etiqueta <span class="apps-optional">opcional</span><input id="apps-edit-tag" type="text" maxlength="20" placeholder="Ej. Finanzas"></label>'
      + '<label class="apps-field">Icono <span class="apps-optional">opcional</span><input id="apps-edit-icon-file" type="file" accept="image/png,image/jpeg,image/webp"><span class="apps-hint">Déjalo vacío para conservar el icono actual</span></label>'
      + '</div>'
      + '<div class="apps-icon-row"><div id="apps-edit-icon-preview" class="apps-icon apps-icon-preview" aria-hidden="true"><i class="fas fa-cube"></i></div>'
      + '<p class="apps-hint">La imagen se sube al almacenamiento del portal y se guarda solo su URL.</p></div>'
      + '<p id="apps-edit-error" class="apps-form-error" role="alert" hidden></p>'
      + '<div class="apps-form-actions"><button type="button" class="apps-btn apps-btn-ghost" data-apps-edit-cancel>Cancelar</button>'
      + '<button id="apps-edit-save" type="submit" class="apps-btn apps-btn-primary">Guardar cambios</button></div>'
      + '</form></div>';
  }

  function setEditError(message) {
    var box = document.getElementById('apps-edit-error');
    if (!box) return;
    box.textContent = message || '';
    box.hidden = !message;
  }

  function setEditPreview(file) {
    if (editIconPreviewUrl) {
      try { URL.revokeObjectURL(editIconPreviewUrl); } catch (e) {}
      editIconPreviewUrl = '';
    }
    var box = document.getElementById('apps-edit-icon-preview');
    if (!box) return;
    if (file) {
      editIconPreviewUrl = URL.createObjectURL(file);
      box.innerHTML = '<img src="' + editIconPreviewUrl + '" alt="Vista previa del icono">';
      return;
    }
    var app = editingId ? findApp(editingId) : null;
    if (app && app.iconUrl) {
      box.innerHTML = '<img src="' + esc(app.iconUrl) + '" alt="">';
      return;
    }
    box.innerHTML = '<i class="fas ' + esc((app && app.icon) || 'fa-cube') + '"></i>';
  }

  function closeEdit() {
    editingId = '';
    setEditError('');
    setEditPreview(null);
    var wrap = document.getElementById('apps-edit-wrap');
    if (wrap) wrap.hidden = true;
  }

  function findApp(id) {
    return getApps().filter(function (item) { return String(item.id) === String(id); })[0] || null;
  }

  function isBuiltinApp(id) {
    return BUILTIN_APPS.some(function (app) { return String(app.id) === String(id); });
  }

  function openEdit(id) {
    var app = findApp(id);
    if (!app) return;
    editingId = String(app.id);
    var wrap = document.getElementById('apps-edit-wrap');
    var nameEl = document.getElementById('apps-edit-name');
    var urlEl = document.getElementById('apps-edit-url');
    var descEl = document.getElementById('apps-edit-description');
    var tagEl = document.getElementById('apps-edit-tag');
    var fileEl = document.getElementById('apps-edit-icon-file');
    var title = document.getElementById('apps-edit-title');
    var addWrap = document.getElementById('apps-form-wrap');
    if (addWrap) addWrap.hidden = true;
    if (title) title.textContent = 'Editar app · ' + app.name;
    if (nameEl) nameEl.value = app.name || '';
    if (urlEl) urlEl.value = normalizeUrl(app.url) || String(app.url || '');
    if (descEl) descEl.value = app.description || '';
    if (tagEl) tagEl.value = app.tag || '';
    if (fileEl) fileEl.value = '';
    setEditError('');
    setEditPreview(null);
    if (wrap) {
      wrap.hidden = false;
      if (nameEl) setTimeout(function () { nameEl.focus(); nameEl.select(); }, 30);
    }
  }

  function setError(message) {
    var box = document.getElementById('apps-form-error');
    if (!box) return;
    box.textContent = message || '';
    box.hidden = !message;
  }

  function setPreview(file) {
    if (iconPreviewUrl) {
      try { URL.revokeObjectURL(iconPreviewUrl); } catch (e) {}
      iconPreviewUrl = '';
    }
    var box = document.getElementById('apps-icon-preview');
    if (!box) return;
    if (!file) {
      box.innerHTML = '<i class="fas fa-cube"></i>';
      return;
    }
    iconPreviewUrl = URL.createObjectURL(file);
    box.innerHTML = '<img src="' + iconPreviewUrl + '" alt="Vista previa del icono">';
  }

  function validateIcon(file) {
    if (!file) return '';
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) return 'Usa una imagen PNG, JPG o WebP.';
    if (file.size > 5 * 1024 * 1024) return 'La imagen no puede pesar más de 5 MB.';
    return '';
  }

  function resetForm() {
    var form = document.getElementById('apps-form');
    if (form) form.reset();
    setPreview(null);
    setError('');
    var wrap = document.getElementById('apps-form-wrap');
    if (wrap) wrap.hidden = true;
    var add = document.getElementById('apps-add');
    if (add) add.setAttribute('aria-expanded', 'false');
  }

  function validarCampos(datos) {
    if (!datos.name) return 'Escribe el nombre de la app.';
    if (datos.name.length > 60) return 'El nombre no puede superar 60 caracteres.';
    if (!datos.url) return 'Escribe una URL válida que empiece con http:// o https://.';
    if (!datos.description) return 'Escribe una descripción breve.';
    if (datos.description.length > 240) return 'La descripción no puede superar 240 caracteres.';
    if (datos.tag.length > 20) return 'La etiqueta no puede superar 20 caracteres.';
    return '';
  }

  async function subirIcono(file, nombre) {
    if (!file) return '';
    if (!window.Media || typeof window.Media.subir !== 'function') {
      throw new Error('La subida de imágenes no está disponible en este navegador.');
    }
    var subido = await window.Media.subir(file, { scope: 'externalApps', title: nombre });
    var url = subido && subido.url ? String(subido.url) : '';
    if (!url) throw new Error('No se pudo obtener la URL del icono.');
    return url;
  }

  function mount() {
    var add = document.getElementById('apps-add');
    var form = document.getElementById('apps-form');
    var wrap = document.getElementById('apps-form-wrap');
    if (!form || !wrap) return;

    if (add) {
      add.addEventListener('click', function () {
        var editWrap = document.getElementById('apps-edit-wrap');
        if (editWrap) editWrap.hidden = true;
        wrap.hidden = false;
        add.setAttribute('aria-expanded', 'true');
        setError('');
        var name = document.getElementById('apps-name');
        if (name) setTimeout(function () { name.focus(); }, 30);
      });
    }

    form.querySelectorAll('[data-apps-cancel]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (saving) return;
        resetForm();
        if (add) add.focus();
      });
    });

    var fileInput = document.getElementById('apps-icon-file');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        var error = validateIcon(file);
        if (error) {
          fileInput.value = '';
          setPreview(null);
          setError(error);
          return;
        }
        setError('');
        setPreview(file || null);
      });
    }

    form.addEventListener('submit', onSubmit);

    var editForm = document.getElementById('apps-edit-form');
    if (editForm) {
      editForm.addEventListener('submit', onEditSubmit);
      editForm.querySelectorAll('[data-apps-edit-cancel]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (saving) return;
          closeEdit();
        });
      });
      var editFile = document.getElementById('apps-edit-icon-file');
      if (editFile) {
        editFile.addEventListener('change', function () {
          var file = editFile.files && editFile.files[0];
          var error = validateIcon(file);
          if (error) {
            editFile.value = '';
            setEditPreview(null);
            setEditError(error);
            return;
          }
          setEditError('');
          setEditPreview(file || null);
        });
      }
    }

    var grid = document.getElementById('apps-grid');
    if (grid) {
      grid.addEventListener('click', function (event) {
        var objetivo = event.target;
        var btnEdit = objetivo && objetivo.closest ? objetivo.closest('[data-apps-edit]') : null;
        if (btnEdit) {
          openEdit(btnEdit.getAttribute('data-apps-edit'));
          return;
        }
        var btnDel = objetivo && objetivo.closest ? objetivo.closest('[data-apps-del]') : null;
        if (btnDel) onDelete(btnDel.getAttribute('data-apps-del'));
      });
    }
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (saving) return;

    var form = event.currentTarget;
    var saveBtn = document.getElementById('apps-save');
    var nameEl = document.getElementById('apps-name');
    var urlEl = document.getElementById('apps-url');
    var descEl = document.getElementById('apps-description');
    var tagEl = document.getElementById('apps-tag');
    var fileInput = document.getElementById('apps-icon-file');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;

    var name = String(nameEl && nameEl.value || '').trim().replace(/\s+/g, ' ');
    var description = String(descEl && descEl.value || '').trim();
    var tag = String(tagEl && tagEl.value || '').trim();
    var url = normalizeUrl(urlEl && urlEl.value);

    function showFormError(message) {
      setError(message);
      saving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Guardar app'; }
    }

    var error = validarCampos({ name: name, description: description, tag: tag, url: url });
    if (error) return showFormError(error);
    var iconError = validateIcon(file);
    if (iconError) return showFormError(iconError);
    if (getApps().some(function (app) { return normalizeUrl(app.url) === url; })) {
      return showFormError('Esa URL ya está en el catálogo.');
    }

    saving = true;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = file ? 'Subiendo icono…' : 'Guardando…';
    }
    setError('');

    try {
      var iconUrl = await subirIcono(file, name);
      var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
      ensureCustomApps().push({
        id: 'app-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        name: name,
        description: description,
        url: url,
        tag: tag,
        iconUrl: iconUrl,
        icon: 'fa-cube',
        custom: true,
        createdAt: new Date().toISOString(),
        createdBy: user ? user.id : null,
        createdByName: user ? (user.name || user.username || '') : ''
      });
      guardar();
      sincronizar();
      aviso('App agregada al catálogo', 'success');
      resetForm();
      if (typeof navigateTo === 'function') navigateTo('apps');
    } catch (e) {
      showFormError('No se pudo guardar la app: ' + (e && e.message ? e.message : 'error desconocido'));
    } finally {
      saving = false;
      if (saveBtn && form.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Guardar app';
      }
    }
  }

  async function onEditSubmit(event) {
    event.preventDefault();
    if (saving || !editingId) return;

    var id = editingId;
    var nameEl = document.getElementById('apps-edit-name');
    var urlEl = document.getElementById('apps-edit-url');
    var descEl = document.getElementById('apps-edit-description');
    var tagEl = document.getElementById('apps-edit-tag');
    var fileInput = document.getElementById('apps-edit-icon-file');
    var saveBtn = document.getElementById('apps-edit-save');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;

    var name = String(nameEl && nameEl.value || '').trim().replace(/\s+/g, ' ');
    var description = String(descEl && descEl.value || '').trim().replace(/\s+/g, ' ');
    var tag = String(tagEl && tagEl.value || '').trim();
    var url = normalizeUrl(urlEl && urlEl.value);

    function fail(message) {
      setEditError(message);
      saving = false;
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Guardar cambios'; }
    }

    var error = validarCampos({ name: name, description: description, tag: tag, url: url });
    if (error) return fail(error);
    var iconError = validateIcon(file);
    if (iconError) return fail(iconError);
    var app = findApp(id);
    if (!app) return fail('Esa app ya no está en el catálogo.');
    if (getApps().some(function (item) {
      return String(item.id) !== String(id) && normalizeUrl(item.url) === url;
    })) {
      return fail('Esa URL ya está en el catálogo.');
    }

    saving = true;
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = file ? 'Subiendo icono…' : 'Guardando…'; }
    setEditError('');

    try {
      var iconUrl = await subirIcono(file, name);
      var equipo = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
      var store = ensureCustomApps();
      var marca = new Date().toISOString();
      var target;
      if (isBuiltinApp(id)) {
        target = store.filter(function (item) { return item && String(item.overrideOf) === String(id); })[0];
        if (!target) {
          target = { id: 'ov-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), overrideOf: String(id), createdAt: marca };
          store.push(target);
        }
        delete target.removed;
        delete target.removedAt;
        delete target.removedBy;
      } else {
        target = store.filter(function (item) { return item && !item.overrideOf && String(item.id) === String(id); })[0];
        if (!target) throw new Error('No se encontró la app en el catálogo.');
      }
      target.name = name;
      target.description = description;
      target.url = url;
      target.tag = tag;
      if (iconUrl) target.iconUrl = iconUrl;
      target.updatedAt = marca;
      target.updatedBy = equipo ? equipo.id : null;
      guardar();
      sincronizar();
      aviso('App actualizada', 'success');
      closeEdit();
      if (typeof navigateTo === 'function') navigateTo('apps');
    } catch (e) {
      fail('No se pudo guardar la app: ' + (e && e.message ? e.message : 'error desconocido'));
    } finally {
      saving = false;
      if (saveBtn && saveBtn.isConnected) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Guardar cambios';
      }
    }
  }

  async function onDelete(id) {
    if (saving) return;
    var app = findApp(id);
    if (!app) return;
    if (!canDeleteApps()) {
      aviso('Solo GM puede borrar apps del catálogo', 'warning');
      return;
    }
    if (!window.confirm('¿Borrar "' + app.name + '" del catálogo? Esta acción no se puede deshacer.')) return;

    saving = true;
    try {
      var marca = new Date().toISOString();
      var equipo = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
      var store = ensureCustomApps();
      if (isBuiltinApp(app.id)) {
        /* La app fija vive en el código: se guarda una marca de borrado en la
         * colección compartida para que desaparezca en todos los equipos. */
        var override = store.filter(function (item) { return item && String(item.overrideOf) === String(app.id); })[0];
        if (!override) {
          override = { id: 'ov-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), overrideOf: String(app.id), createdAt: marca };
          store.push(override);
        }
        override.removed = true;
        override.removedAt = marca;
        override.removedBy = equipo ? equipo.id : null;
        guardar();
        sincronizar();
        aviso('App borrada del catálogo', 'success');
        if (typeof navigateTo === 'function') navigateTo('apps');
        return;
      }

      var indice = -1;
      store.some(function (item, i) {
        if (item && !item.overrideOf && String(item.id) === String(app.id)) { indice = i; return true; }
        return false;
      });
      if (indice < 0) throw new Error('No se encontró la app en el catálogo.');
      var quitada = store[indice];
      store.splice(indice, 1);
      guardar();

      var permanente = true;
      if (typeof window.borrarExplicito === 'function') {
        permanente = await window.borrarExplicito('externalApps', app.id);
      }
      if (quitada && quitada.iconUrl && typeof window.__bbPurgarArchivos === 'function') {
        try { await window.__bbPurgarArchivos([quitada.iconUrl]); } catch (e) { /* archivo externo o ya borrado */ }
      }
      aviso(permanente ? 'App borrada del catálogo' : 'App borrada en este equipo; se completará al reconectar',
        permanente ? 'success' : 'warning');
      if (typeof navigateTo === 'function') navigateTo('apps');
    } catch (e) {
      aviso('No se pudo borrar la app: ' + (e && e.message ? e.message : 'error desconocido'), 'error');
    } finally {
      saving = false;
    }
  }

  function campoBusqueda() {
    /* Reutiliza el filtro compartido de Academia (helper global del legacy). */
    return (typeof acCampoBusqueda === 'function')
      ? acCampoBusqueda('apps-grid', 'Buscar app, etiqueta o descripción…')
      : '';
  }

  function renderAppsExternas() {
    var apps = getApps();
    var manage = canManageApps();
    var puedeBorrar = canDeleteApps();
    var cards = apps.length
      ? apps.map(function (app) { return card(app, manage, puedeBorrar); }).join('')
      : '<div class="apps-empty"><i class="fas fa-cubes"></i><strong>Todavía no hay apps</strong><p>Agrega la primera entrada al catálogo.</p></div>';
    var acciones = campoBusqueda()
      + (manage ? '<button id="apps-add" type="button" class="apps-add" aria-expanded="false" aria-controls="apps-form-wrap"><i class="fas fa-plus"></i> Agregar app</button>' : '');
    return '<div class="apps-shell">'
      + '<div class="apps-head"><div><p class="apps-eyebrow">GADGETS Y APPS</p>'
      + '<h1>Apps del equipo</h1>'
      + '<p class="apps-intro">Aplicaciones externas que usamos a diario. Cada una se abre en su propio sitio y conserva su inicio de sesión.</p></div>'
      + '<div class="apps-head-actions">' + acciones + '</div>'
      + '</div>'
      + (manage ? formHtml() + editFormHtml() : '')
      + '<div id="apps-grid" class="apps-grid">' + cards + '</div>'
      + '<p class="apps-foot">' + (manage ? 'Las apps nuevas se guardan en el catálogo compartido. Los iconos se suben al almacenamiento del portal.' : 'Para sumar otra app, pide a dirección o al equipo de contenido.') + '</p>'
      + '</div>';
  }

  window.renderAppsExternas = renderAppsExternas;
  window.AppsExternas = { mount: mount, list: getApps };
})();
