"""Pydantic schemas for API requests and responses"""
import math

from pydantic import AliasChoices, BaseModel, EmailStr, Field, field_validator, model_validator, StringConstraints
from typing import Optional, List, Literal, Dict, Any, Annotated, Union
from datetime import datetime
from uuid import UUID


# User Schemas
class UserBase(BaseModel):
    email: EmailStr
    username: str = Field(..., min_length=3, max_length=100)
    full_name: Optional[str] = None


class UserCreate(UserBase):
    password: str = Field(..., min_length=8)


class NodePosition(BaseModel):
    x: float
    y: float

    @field_validator("x", "y")
    @classmethod
    def _finite(cls, v: float) -> float:
        # NaN и бесконечность парсер JSON может пропустить
        if not math.isfinite(v):
            raise ValueError("координата должна быть конечным числом")
        return v


# Цвет строго #rrggbb: произвольная строка попала бы в CSS на клиенте
HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]


class SolidStyle(BaseModel):
    type: Literal["solid"]
    color: HexColor


class GradientStyle(BaseModel):
    type: Literal["gradient"]
    from_: HexColor = Field(..., alias="from")
    to: HexColor
    angle: float = Field(..., ge=0, le=360)

    model_config = {"populate_by_name": True}

    @field_validator("angle")
    @classmethod
    def _finite_angle(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("угол должен быть конечным числом")
        return v


NodeStyle = Annotated[Union[SolidStyle, GradientStyle], Field(discriminator="type")]


class PreferencesUpdate(BaseModel):
    """Частичное обновление настроек: непереданные поля не меняются"""
    theme: Optional[Literal["silver", "dark", "light", "glass"]] = None
    glass_blur: Optional[int] = Field(None, ge=0, le=40)
    # Сила преломления стекла: 0 выключает эффект
    glass_refraction: Optional[int] = Field(None, ge=0, le=100)
    graph_mode: Optional[Literal["free", "fixed"]] = None
    positions: Optional[Dict[Annotated[str, StringConstraints(max_length=128)], NodePosition]] = None
    node_styles: Optional[Dict[Annotated[str, StringConstraints(max_length=128)], NodeStyle]] = None

    @model_validator(mode="after")
    def _no_null_except_positions(self):
        # Явный null допустим только для positions и node_styles (сброс)
        for f in ("theme", "glass_blur", "glass_refraction", "graph_mode"):
            if f in self.model_fields_set and getattr(self, f) is None:
                raise ValueError(f"{f} не может быть null")
        return self

    @field_validator("positions")
    @classmethod
    def _limit_positions(cls, v):
        if v is not None and len(v) > 200:
            raise ValueError("не более 200 позиций")
        return v

    @field_validator("node_styles")
    @classmethod
    def _limit_node_styles(cls, v):
        if v is not None and len(v) > 200:
            raise ValueError("не более 200 стилей")
        return v


class UserLogin(BaseModel):
    # Логин или почта; старое поле «email» тоже принимается
    login: str = Field(..., min_length=1, validation_alias=AliasChoices("login", "email"))
    password: str


class UserResponse(UserBase):
    id: UUID
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    role: str
    email_verified: bool
    created_at: datetime
    last_login: Optional[datetime] = None
    subscription_plan: str
    generations_count: int
    subscription_expires_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class MeResponse(UserResponse):
    # Настройки видны только владельцу: поле есть лишь в ответе GET /me, не в публичном профиле
    preferences: Optional[Dict[str, Any]] = None


class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class TokenData(BaseModel):
    user_id: Optional[UUID] = None


# Module and Lesson Schemas (defined first for forward references)
class LessonBase(BaseModel):
    title: str
    content: Optional[str] = None
    duration_minutes: Optional[int] = None
    order: int = 0


class LessonCreate(LessonBase):
    pass


class LessonResponse(LessonBase):
    id: UUID
    module_id: UUID
    created_at: datetime

    class Config:
        from_attributes = True


class ModuleBase(BaseModel):
    title: str
    description: Optional[str] = None
    order: int = 0


class ModuleCreate(ModuleBase):
    lessons: Optional[List[LessonCreate]] = None


class ModuleResponse(ModuleBase):
    id: UUID
    course_id: UUID
    lessons: List[LessonResponse] = []
    created_at: datetime

    class Config:
        from_attributes = True


# Category Schemas
class CategoryBase(BaseModel):
    label: str
    description: Optional[str] = None


class CategoryBrief(BaseModel):
    """Категория курса: подтема с вложенной сферой (глубина дерева 2)"""
    id: UUID
    label: str
    icon: Optional[str] = None
    parent: Optional["CategoryBrief"] = None

    class Config:
        from_attributes = True


class CategoryResponse(CategoryBase):
    id: UUID
    icon: Optional[str] = None
    parent_id: Optional[UUID] = None
    created_at: datetime
    # We might want to include courses count or something, but for now keep it simple

    class Config:
        from_attributes = True


# Course Schemas
class CourseBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=255, description="Course title")
    description: Optional[str] = Field(None, max_length=5000, description="Course description")
    category_id: Optional[UUID] = None
    format: Optional[str] = Field(None, max_length=50)
    level: Optional[str] = Field(None, max_length=50)
    duration: Optional[str] = Field(None, max_length=100)
    intensity: Optional[str] = Field(None, max_length=50)
    goal: Optional[str] = Field(None, max_length=1000)
    is_paid: bool = False
    price: Optional[float] = Field(None, ge=0, description="Price must be non-negative")
    # По умолчанию курс не в Сообществе (открывается по ссылке)
    is_public: bool = False
    is_private: bool = False
    tags: Optional[List[str]] = Field(None, max_items=20, description="Maximum 20 tags")


class CourseCreate(CourseBase):
    modules: Optional[List[ModuleCreate]] = None


class CourseUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    category_id: Optional[UUID] = None
    format: Optional[str] = None
    level: Optional[str] = None
    duration: Optional[str] = None
    is_paid: Optional[bool] = None
    price: Optional[float] = None
    is_public: Optional[bool] = None
    is_private: Optional[bool] = None
    tags: Optional[List[str]] = None


class CourseResponse(CourseBase):
    id: UUID
    created_by: UUID
    share_link: Optional[str] = None
    published_at: Optional[datetime] = None
    views: int
    created_at: datetime
    updated_at: datetime
    modules: Optional[List[ModuleResponse]] = []
    category: Optional[CategoryBrief] = None

    class Config:
        from_attributes = True


# Enrollment Schemas
class EnrollmentCreate(BaseModel):
    course_id: UUID


class EnrollmentResponse(BaseModel):
    id: UUID
    user_id: UUID
    course_id: UUID
    enrolled_at: datetime
    progress_percent: int
    last_accessed_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    class Config:
        from_attributes = True


# Progress Schemas
class ProgressUpdate(BaseModel):
    lesson_id: UUID
    completed: bool = True
    time_spent_minutes: Optional[int] = None


class ProgressResponse(BaseModel):
    course_id: UUID
    progress_percent: int
    completed_lessons: int
    total_lessons: int
    completed_lesson_ids: List[UUID] = []
    last_accessed: Optional[datetime] = None
    completed_at: Optional[datetime] = None


# Discussion Schemas
class DiscussionBase(BaseModel):
    title: str = Field(..., min_length=1, max_length=255, description="Discussion title")
    content: str = Field(..., min_length=1, max_length=10000, description="Discussion content (max 10000 chars)")


class DiscussionCreate(DiscussionBase):
    course_id: UUID


class DiscussionResponse(DiscussionBase):
    id: UUID
    course_id: UUID
    author_id: UUID
    likes_count: int
    is_pinned: bool
    created_at: datetime
    updated_at: datetime
    replies: List['DiscussionReplyResponse'] = []

    class Config:
        from_attributes = True


class DiscussionReplyBase(BaseModel):
    content: str = Field(..., min_length=1, max_length=5000, description="Reply content (max 5000 chars)")


class DiscussionReplyCreate(DiscussionReplyBase):
    discussion_id: UUID


class DiscussionReplyResponse(DiscussionReplyBase):
    id: UUID
    discussion_id: UUID
    author_id: UUID
    likes_count: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


# Update forward references
DiscussionResponse.model_rebuild()
DiscussionReplyResponse.model_rebuild()
CourseResponse.model_rebuild()


class SubtopicSkillOut(BaseModel):
    id: str
    label: str
    icon: Optional[str] = None
    percent: int
    level: str


class SkillOut(BaseModel):
    id: str
    sphere: str
    icon: Optional[str] = None
    percent: int
    level: str
    subtopics: List[SubtopicSkillOut]


class SkillsResponse(BaseModel):
    overall_percent: int
    skills: List[SkillOut]
