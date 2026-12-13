import { StoreProvider } from "@/components/StoreProvider";
import { App } from "@/components/App";

export default function Page() {
  return (
    <StoreProvider>
      <App />
    </StoreProvider>
  );
}
