const installButton = document.getElementById('install');
const installDialog = document.getElementById('installDialog');
const standalone = window.matchMedia('(display-mode: standalone)');
let installPrompt = null;
let installed = false;

function updateInstallButton() {
  installButton.hidden = installed || standalone.matches || navigator.standalone === true;
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
});

window.addEventListener('appinstalled', () => {
  installed = true;
  installPrompt = null;
  updateInstallButton();
});

standalone.addEventListener('change', updateInstallButton);
updateInstallButton();

installButton.addEventListener('click', async () => {
  if (!installPrompt) {
    installDialog.showModal();
    return;
  }

  const prompt = installPrompt;
  installPrompt = null;
  installButton.disabled = true;
  try {
    await prompt.prompt();
  } catch (error) {
    console.error(error);
    installDialog.showModal();
  } finally {
    installButton.disabled = false;
  }
});
