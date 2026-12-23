import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export enum DietaryPreference {
  VEG = 'veg',
  NONVEG = 'nonveg',
  JAIN = 'jain',
  EGGETARIAN = 'eggetarian',
}

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
}

@Schema({ collection: 'users', timestamps: true })
export class User {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true, index: true })
  email!: string;

  @Prop({ type: String, required: true, select: false })
  passwordHash!: string;

  @Prop({ type: String })
  phone?: string;

  @Prop({ type: String })
  address?: string;

  @Prop({ type: String })
  city?: string;

  @Prop({ type: String, enum: Object.values(DietaryPreference), index: true })
  dietaryPreference?: DietaryPreference;

  @Prop({ type: [String], default: [] })
  allergens!: string[];

  @Prop({ type: Number })
  defaultBudget?: number;

  @Prop({ type: [String], default: [] })
  preferredCuisines!: string[];

  @Prop({ type: Number, min: 0, max: 3 })
  spicePreference?: number;

  @Prop({ type: [String], default: [] })
  favoriteRestaurantIds!: string[];

  @Prop({ type: [String], default: [] })
  favoriteDishIds!: string[];

  @Prop({ type: Boolean, default: true, index: true })
  isActive!: boolean;

  @Prop({ type: String, enum: Object.values(UserRole), default: UserRole.USER })
  role!: UserRole;

  createdAt?: Date;
  updatedAt?: Date;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.set('toJSON', {
  transform: (_doc, ret) => {
    const { passwordHash: _passwordHash, __v: _version, ...safe } = ret;
    return safe;
  },
});

export interface UserJWTPayload {
  sub: string;
  email: string;
  role: string;
}
