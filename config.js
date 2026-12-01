// Identifiant client OAuth Google : public par nature, ce n'est PAS un secret.
// relay : adresse du relais de notifications (Cloudflare Worker) ; elle doit aussi figurer dans la CSP d'index.html.
window.TRI_CONFIG = Object.freeze({
  clientId: "264266810399-8p6iulna0v04ardma9gdaeo882s9kcdp.apps.googleusercontent.com",
  firstName: "Clément",
  relay: "https://tri-push.clement-dammarez.workers.dev"
});
