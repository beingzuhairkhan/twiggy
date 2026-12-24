"use client";
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { api, type User } from "@/lib/api";
import { PageTitle, Spinner } from "@/components/shell";

const schema = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters.").max(100),
  phone: z.string().trim().refine(value => !value || (/^\+?[0-9\s()-]{7,20}$/.test(value) && value.replace(/\D/g, "").length >= 7 && value.replace(/\D/g, "").length <= 15), "Enter a valid phone number."),
  address: z.string().trim().max(200).refine(value => !value || value.length >= 8, "Enter a complete delivery address."),
  city: z.string().max(100),
  diet: z.enum(["", "veg", "eggetarian", "jain", "nonveg"]),
  allergens: z.string(),
  budget: z.coerce.number().min(0).max(100000),
  cuisines: z.array(z.string()),
  spice: z.coerce.number().min(0).max(3),
});
type Values = z.infer<typeof schema>;
const defaults: Values = { name: "", phone: "", address: "", city: "", diet: "", allergens: "", budget: 0, cuisines: [], spice: 2 };
const cities = ["Ahmedabad", "Bengaluru", "Chennai", "Delhi", "Hyderabad", "Jaipur", "Kolkata", "Mumbai", "Pune"];
export default function Profile() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["profile"], queryFn: () => api<User>("/api/users/profile") });
  const cuisinesQuery = useQuery({ queryKey: ["discover-cuisines"], queryFn: ({ signal }) => api<string[]>("/api/restaurants/categories", { signal }), staleTime: 300_000 });
  const form = useForm<z.input<typeof schema>, unknown, Values>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => { if (query.data) form.reset({ name: query.data.name, phone: query.data.phone || "", address: query.data.address || "", city: query.data.city || "", diet: query.data.dietaryPreference || "", allergens: query.data.allergens?.join(", ") || "", budget: query.data.defaultBudget ? query.data.defaultBudget / 100 : 0, cuisines: query.data.preferredCuisines || [], spice: query.data.spicePreference ?? 2 }); }, [query.data, form]);
  const save = useMutation({ mutationFn: (value: Values) => api<User>("/api/users/profile", { method: "PATCH", body: JSON.stringify({ name: value.name, phone: value.phone || undefined, address: value.address || undefined, city: value.city || undefined, dietaryPreference: value.diet || undefined, allergens: value.allergens.split(",").map(v => v.trim()).filter(Boolean), defaultBudget: value.budget ? Math.round(value.budget * 100) : undefined, preferredCuisines: value.cuisines, spicePreference: value.spice }) }), onSuccess: user => { client.setQueryData(["profile"], user); void client.invalidateQueries({ queryKey: ["discover-feeds"] }); void client.invalidateQueries({ queryKey: ["restaurants"] }); void client.invalidateQueries({ queryKey: ["menu"] }); toast.success("Your details are saved."); window.dispatchEvent(new Event("twiggy:auth")); }, onError: error => toast.error(error instanceof Error ? error.message : "Could not save your profile.") });
  if (query.isPending) return <div className="loading-page"><Spinner/> Getting your details</div>;
  if (query.isError) return <div className="inner-page"><div className="page-error" role="alert">{query.error.message}</div></div>;
  const cityOptions = [...new Set([...cities, query.data.city].filter((city): city is string => Boolean(city?.trim())))].sort();
  const cuisineOptions = [...new Set([...(cuisinesQuery.data ?? []), ...query.data.preferredCuisines])];
  const selectedCuisines = form.watch("cuisines");
  return <div className="inner-page"><PageTitle eyebrow="A LITTLE MORE YOU" title="Your profile." subtitle="Help Genie find food that feels like you."/><form className="profile-card" onSubmit={form.handleSubmit(value => save.mutate(value))} noValidate><div className="profile-grid">
    <label>Name<input {...form.register("name")}/>{form.formState.errors.name && <small role="alert">{form.formState.errors.name.message}</small>}</label><label>Email<input value={query.data.email} disabled/></label><label>Phone<input {...form.register("phone")} inputMode="tel" autoComplete="tel"/>{form.formState.errors.phone && <small role="alert">{form.formState.errors.phone.message}</small>}</label><label>City<select {...form.register("city")}><option value="">Choose your city</option>{cityOptions.map(city => <option key={city} value={city}>{city}</option>)}</select></label><label className="span-all">Delivery address<input {...form.register("address")} autoComplete="street-address"/>{form.formState.errors.address && <small role="alert">{form.formState.errors.address.message}</small>}</label>
    <label>Dietary preference<select {...form.register("diet")}><option value="">No preference</option><option value="veg">Vegetarian</option><option value="eggetarian">Eggetarian</option><option value="jain">Jain</option><option value="nonveg">Non-vegetarian</option></select></label><label>Default budget (₹)<input type="number" min="0" {...form.register("budget")}/></label><label>Allergens, comma separated<input {...form.register("allergens")}/></label><fieldset className="cuisine-preferences"><legend>Preferred cuisines</legend>{cuisinesQuery.isError ? <span className="field-note" role="alert">Could not load cuisines. <button type="button" className="text-link" onClick={() => void cuisinesQuery.refetch()}>Retry</button></span> : cuisineOptions.map(cuisine => <button type="button" key={cuisine} className={`cuisine-chip ${selectedCuisines.includes(cuisine) ? "selected" : ""}`} aria-pressed={selectedCuisines.includes(cuisine)} onClick={() => form.setValue("cuisines", selectedCuisines.includes(cuisine) ? selectedCuisines.filter(value => value !== cuisine) : [...selectedCuisines, cuisine], { shouldDirty: true, shouldValidate: true })}>{cuisine}</button>)}</fieldset><label>Spice preference<select {...form.register("spice")}><option value="0">No spice</option><option value="1">Mild</option><option value="2">Medium</option><option value="3">Hot</option></select></label></div><p className="profile-safety">Preferences guide discovery; restaurant and backend checks remain authoritative.</p><button className="button button-coral" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save changes ↗"}</button></form></div>;
}
