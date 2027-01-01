/**
 * Service worker registration with the safe update flow: when a new version
 * is waiting, the player chooses when to apply it. Nothing ever force-reloads
 * an in-progress game — the prompt is a passive corner element that can be
 * dismissed or acted on, and the update simply stays waiting otherwise.
 */
import { registerSW } from 'virtual:pwa-register';

export function initPwa(): void {
  if (import.meta.env.DEV) return; // no SW noise during development

  const updateSW = registerSW({
    onNeedRefresh() {
      showUpdatePrompt(() => {
        void updateSW(true);
      });
    },
    onOfflineReady() {
      // First visit finished precaching; nothing the player needs to do.
    },
  });
}

function showUpdatePrompt(apply: () => void): void {
  const prompt = document.createElement('div');
  prompt.className = 'update-prompt';
  prompt.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.textContent = 'A new version is available.';
  prompt.appendChild(text);

  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.textContent = 'Update';
  applyButton.addEventListener('click', () => {
    prompt.remove();
    apply();
  });
  prompt.appendChild(applyButton);

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = 'Later';
  dismiss.addEventListener('click', () => prompt.remove());
  prompt.appendChild(dismiss);

  document.body.appendChild(prompt);
}
