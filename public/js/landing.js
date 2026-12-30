/**
 * Clean Landing Error Handler (Digital Card & Página Web Express — zero innerHTML)
 */
(function () {
  'use strict';

  const MESSAGES = {
    oauth_not_configured: 'Faltan las credenciales de Google OAuth en los secretos de Cloudflare.',
    cancelled: 'Se canceló el inicio de sesión con Google.',
    invalid_state: 'Sesión de acceso expirada. Intenta nuevamente.',
    state_tampered: 'Verificación de seguridad OAuth rechazada.',
    token_exchange_failed: 'Error al validar tu cuenta con Google. Intenta de nuevo.',
    unverified_email: 'Tu cuenta de Gmail debe estar verificada.',
  };

  document.addEventListener('DOMContentLoaded', () => {
    const err = new URLSearchParams(window.location.search).get('auth_error');
    const box = document.getElementById('landing-error');
    if (err && box) {
      box.textContent = MESSAGES[err] || `Error de acceso: ${err}`;
      box.classList.remove('hidden');
    }
  });
})();
