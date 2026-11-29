export function readinessStatus(score: number | null | undefined) {
  if (score == null) return 'incomplete';
  if (score >= 75) return 'proceed';
  return score >= 45 ? 'review' : 'improve';
}

export function readinessHeadline(score: number | null | undefined, t: (en: string, hi: string) => string) {
  switch (readinessStatus(score)) {
    case 'proceed': return t('You can move forward', 'आप अगले चरण में जा सकते हैं');
    case 'review': return t('Review needed before you can move forward', 'आगे बढ़ने से पहले समीक्षा ज़रूरी है');
    case 'improve': return t('Improve your readiness before continuing', 'आगे बढ़ने से पहले अपनी तैयारी सुधारें');
    default: return t('More information needed to assess readiness', 'तैयारी जाँचने के लिए और जानकारी चाहिए');
  }
}
