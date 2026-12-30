/** Stub de next/navigation para montar telas fora do Next (somente testes). */
export const useRouter = () => ({ push() {}, replace() {}, refresh() {}, back() {}, prefetch() {} });
export const usePathname = () => "/w/teste/create/clips";
export const useSearchParams = () => new URLSearchParams(location.search);
