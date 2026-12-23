import { Suspense } from "react";
import { RestaurantBrowser } from "@/components/restaurant-browser";
export default function Search(){return <Suspense fallback={<div className="loading-page">Searching nearby…</div>}><RestaurantBrowser/></Suspense>}
