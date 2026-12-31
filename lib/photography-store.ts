import { Photography, photographyCategories } from './photography';
import { d1CatalogStore } from '../db/d1-catalog-store';

export function photographyStore() {
 return d1CatalogStore<{categories:string[];designs:Photography[]}>('photography_catalog', {categories: photographyCategories, designs: []});
}
