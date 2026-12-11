import { useEffect, useState, type RefObject } from "react";
import { request } from "./bridge";

const avatars = new Map<string, Promise<string>>();
const cacheLimit = 48;

function resolve(url: string) {
  const cached = avatars.get(url);
  if (cached) return cached;
  const loading = request("avatar", { url })
    .then(({ src }) => src)
    .catch(() => {
      if (avatars.get(url) === loading) avatars.delete(url);
      return "";
    });
  avatars.set(url, loading);
  if (avatars.size > cacheLimit) {
    const oldest = avatars.keys().next().value;
    if (oldest) avatars.delete(oldest);
  }
  return loading;
}

export function useTaskAvatar(url: string | undefined, ref: RefObject<HTMLElement | null>) {
  const [image, setImage] = useState<{ url: string; src: string }>();
  useEffect(() => {
    if (!url || !ref.current) return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void resolve(url).then((src) => {
          if (active && src) setImage({ url, src });
        });
      },
      { rootMargin: "48px" },
    );
    observer.observe(ref.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [url, ref]);
  return image?.url === url ? image?.src : undefined;
}
