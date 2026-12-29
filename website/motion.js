// Decoration only. Sections stay visible if this file does not run.
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (!still && "IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("shown");
          observer.unobserve(entry.target);
        }
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  for (const element of document.querySelectorAll(
    ".change > *, .cli > *, .faq > *, .sources > *",
  )) {
    if (element.getBoundingClientRect().top > innerHeight) {
      element.classList.add("reveal");
      observer.observe(element);
    }
  }
}
