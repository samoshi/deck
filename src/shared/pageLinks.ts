/** Makes every plain link in a posted page open a new window, which main
 *  sends to the browser instead of navigating the frame in the panel. */
export const withLinksOut = (page: string) => {
  const base = '<base target="_blank">';
  if (/<base\s/i.test(page)) return page;
  return /<head(\s[^>]*)?>/i.test(page) ? page.replace(/<head(\s[^>]*)?>/i, (head) => `${head}${base}`) : `${base}${page}`;
};
