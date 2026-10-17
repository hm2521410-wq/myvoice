import { useEffect } from "react";
import { useToast } from "./ui/useToast";

export default function ProviderNoticeListener() {
  const { toast } = useToast();
  useEffect(() => {
    const receive = (event: Event) =>
      toast({ title: (event as CustomEvent<string>).detail, duration: 7000 });
    window.addEventListener("myvoice-provider-notice", receive);
    return () => window.removeEventListener("myvoice-provider-notice", receive);
  }, [toast]);
  return null;
}
