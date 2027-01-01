import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

import type { MenuItem } from "./go-foodie-menu";

export type CartLine = Pick<MenuItem, "id" | "name" | "category" | "price"> & { quantity: number };

type CartContextValue = {
  lines: CartLine[];
  count: number;
  subtotal: number;
  add: (item: MenuItem) => void;
  removeOne: (id: string) => void;
  clear: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const add = useCallback((item: MenuItem) => {
    if (item.price === undefined || item.priceNeedsConfirmation) return;
    setLines((current) => {
      const existing = current.find((line) => line.id === item.id);
      return existing
        ? current.map((line) => line.id === item.id ? { ...line, quantity: line.quantity + 1 } : line)
        : [...current, { id: item.id, name: item.name, category: item.category, price: item.price, quantity: 1 }];
    });
  }, []);
  const removeOne = useCallback((id: string) => setLines((current) => current.flatMap((line) =>
    line.id !== id ? [line] : line.quantity > 1 ? [{ ...line, quantity: line.quantity - 1 }] : [],
  )), []);
  const clear = useCallback(() => setLines([]), []);
  const value = useMemo(() => ({
    lines,
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    subtotal: lines.reduce((sum, line) => sum + (line.price ?? 0) * line.quantity, 0),
    add,
    removeOne,
    clear,
  }), [lines, add, removeOne, clear]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within CartProvider");
  return context;
}
