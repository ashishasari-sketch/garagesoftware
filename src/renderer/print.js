(async function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  const kind = params.get('kind');
  const id = Number(params.get('id'));
  const settings = await window.api.db('getSettings');
  const el = document.getElementById('doc');
  if (kind === 'invoice') {
    const inv = await window.api.db('getInvoice', id);
    el.innerHTML = window.GarageDocs.renderInvoice(inv, settings);
  } else if (kind === 'jobcard') {
    const job = await window.api.db('getJobCard', id);
    el.innerHTML = window.GarageDocs.renderJobCard(job, settings);
  }
  window.__ready = true;
  window.dispatchEvent(new Event('print-ready'));
})();
