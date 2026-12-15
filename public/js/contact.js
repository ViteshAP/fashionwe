document.addEventListener('DOMContentLoaded', async function () {
  var loading = document.getElementById('contact-loading');
  var emailRow = document.getElementById('contact-email-row');
  var emailLink = document.getElementById('contact-email');
  var mobileRow = document.getElementById('contact-mobile-row');
  var mobileLink = document.getElementById('contact-mobile');
  var error = document.getElementById('contact-error');
  if (!loading || !emailRow || !mobileRow) return;
  try {
    var response = await fetch('/api/contact', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Contact request failed');
    var contact = await response.json();
    loading.hidden = true;
    if (typeof contact.email === 'string' && contact.email) {
      emailLink.textContent = contact.email;
      emailLink.href = 'mailto:' + contact.email;
      emailRow.hidden = false;
    }
    if (typeof contact.mobile === 'string' && contact.mobile) {
      mobileLink.textContent = contact.mobile;
      mobileLink.href = 'tel:' + contact.mobile;
      mobileRow.hidden = false;
    }
  } catch (_) {
    loading.hidden = true;
    error.hidden = false;
  }
});
