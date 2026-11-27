import type { Metadata } from "next";
import { WarrantyLookup } from "./warranty-lookup";
import { getStoreInfo } from "@/lib/store-settings";

export const metadata: Metadata = {
  title: "Check your warranty",
  description: "Look up your device's warranty status by IMEI, serial number, or barcode.",
};

export default async function WarrantyPage() {
  const store = await getStoreInfo();
  return <WarrantyLookup shopName={store.name} />;
}
