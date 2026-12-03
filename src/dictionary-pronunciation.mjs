export function bestOewnPronunciation(senses) {
  for (const sense of senses || []) {
    for (const pronunciation of sense.pronunciations || []) {
      const value = String(pronunciation.value || "").trim();
      if (!value) continue;
      return /^[\/\[].*[\/\]]$/.test(value) ? value : `/${value}/`;
    }
  }
  return "";
}
