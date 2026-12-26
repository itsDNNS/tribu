// Offline documents and the error boundary must work without the app's locale bundles.
const messages = {
  en: ["The page could not be loaded. Reload to try again.", "Reload", "You're offline", "Try again", "Page not found", "Go to Today"],
  de: ["Die Seite konnte nicht geladen werden. Lade sie neu, um es erneut zu versuchen.", "Neu laden", "Du bist offline", "Erneut versuchen", "Diese Seite gibt es nicht", "Zu Heute"],
  bg: ["Страницата не можа да се зареди. Презаредете, за да опитате отново.", "Презареди", "Нямате връзка", "Опитайте отново", "Страницата не е намерена", "Към Днес"],
  cs: ["Stránku se nepodařilo načíst. Načtěte ji znovu a zkuste to ještě jednou.", "Znovu načíst", "Jste offline", "Zkusit znovu", "Stránka nenalezena", "Přejít na Dnes"],
  da: ["Siden kunne ikke indlæses. Genindlæs siden for at prøve igen.", "Genindlæs", "Du er offline", "Prøv igen", "Siden blev ikke fundet", "Gå til I dag"],
  el: ["Δεν ήταν δυνατή η φόρτωση της σελίδας. Κάντε επαναφόρτωση για να δοκιμάσετε ξανά.", "Επαναφόρτωση", "Είστε εκτός σύνδεσης", "Δοκιμάστε ξανά", "Η σελίδα δεν βρέθηκε", "Μετάβαση στο Σήμερα"],
  es: ["No se pudo cargar la página. Recárgala para intentarlo de nuevo.", "Recargar", "Sin conexión", "Reintentar", "Página no encontrada", "Ir a Hoy"],
  et: ["Lehte ei õnnestunud laadida. Proovi uuesti laadida.", "Laadi uuesti", "Oled võrguühenduseta", "Proovi uuesti", "Lehte ei leitud", "Ava Täna"],
  fi: ["Sivua ei voitu ladata. Lataa sivu uudelleen yrittääksesi uudelleen.", "Lataa uudelleen", "Olet offline-tilassa", "Yritä uudelleen", "Sivua ei löytynyt", "Siirry Tänään-näkymään"],
  fr: ["La page n'a pas pu être chargée. Rechargez-la pour réessayer.", "Recharger", "Vous êtes hors ligne", "Réessayer", "Page introuvable", "Aller à Aujourd'hui"],
  ga: ["Níorbh fhéidir an leathanach a luchtú. Athlódáil chun triail eile a bhaint as.", "Athlódáil", "Tá tú as líne", "Bain triail eile as", "Níor aimsíodh an leathanach", "Téigh go hInniu"],
  hr: ["Stranicu nije bilo moguće učitati. Ponovno je učitaj da pokušaš ponovno.", "Ponovno učitaj", "Nemaš internetsku vezu", "Pokušaj ponovno", "Stranica nije pronađena", "Idi na Danas"],
  hu: ["Az oldalt nem sikerült betölteni. Töltse újra az oldalt.", "Újratöltés", "Offline állapotban van", "Újrapróbálkozás", "Az oldal nem található", "Ugrás a Ma nézetre"],
  it: ["Impossibile caricare la pagina. Ricaricala per riprovare.", "Ricarica", "Sei offline", "Riprova", "Pagina non trovata", "Vai a Oggi"],
  lt: ["Puslapio įkelti nepavyko. Įkelkite jį iš naujo ir bandykite dar kartą.", "Įkelti iš naujo", "Esate neprisijungę", "Bandyti dar kartą", "Puslapis nerastas", "Eiti į Šiandien"],
  lv: ["Lapu neizdevās ielādēt. Pārlādējiet to, lai mēģinātu vēlreiz.", "Pārlādēt", "Jūs esat bezsaistē", "Mēģināt vēlreiz", "Lapa nav atrasta", "Doties uz Šodien"],
  nb: ["Siden kunne ikke lastes. Last den inn på nytt for å prøve igjen.", "Last inn på nytt", "Du er frakoblet", "Prøv igjen", "Siden ble ikke funnet", "Gå til I dag"],
  nl: ["De pagina kon niet worden geladen. Herlaad om het opnieuw te proberen.", "Herladen", "Je bent offline", "Opnieuw proberen", "Pagina niet gevonden", "Naar Vandaag"],
  pl: ["Nie udało się wczytać strony. Odśwież ją, aby spróbować ponownie.", "Odśwież", "Jesteś offline", "Spróbuj ponownie", "Nie znaleziono strony", "Przejdź do Dziś"],
  pt: ["Não foi possível carregar a página. Recarregue para tentar novamente.", "Recarregar", "Você está offline", "Tentar novamente", "Página não encontrada", "Ir para Hoje"],
  ro: ["Pagina nu a putut fi încărcată. Reîncărcați pentru a încerca din nou.", "Reîncărcați", "Sunteți offline", "Încercați din nou", "Pagina nu a fost găsită", "Mergi la Azi"],
  sk: ["Stránku sa nepodarilo načítať. Načítajte ju znova a skúste to ešte raz.", "Znovu načítať", "Ste offline", "Skúsiť znova", "Stránka sa nenašla", "Prejsť na Dnes"],
  sl: ["Strani ni bilo mogoče naložiti. Ponovno jo naloži in poskusi znova.", "Ponovno naloži", "Brez povezave", "Poskusi znova", "Stran ni bila najdena", "Pojdi na Danes"],
  sv: ["Sidan kunde inte läsas in. Ladda om sidan för att försöka igen.", "Ladda om", "Du är offline", "Försök igen", "Sidan hittades inte", "Gå till Idag"],
};

function recoveryCopy(saved) {
  try { saved ||= localStorage.getItem('tribu_lang'); } catch {}
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages || [navigator.language];
  const lang = [saved, ...languages].map(code => code?.toLowerCase().split('-')[0])
    .find(code => Object.hasOwn(messages, code)) || 'en';
  const [error, reload, offline, retry, missing, home] = messages[lang];
  return { lang, error, reload, offline, retry, missing, home };
}

if (typeof module !== 'undefined') {
  module.exports = recoveryCopy;
} else {
  const copy = recoveryCopy();
  document.documentElement.lang = copy.lang;
  document.title = copy.offline;
  document.querySelector('[data-copy="retry"]').onclick = () => location.reload();
  for (const node of document.querySelectorAll('[data-copy]')) node.textContent = copy[node.dataset.copy];
}
