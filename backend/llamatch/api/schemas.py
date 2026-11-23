"""Response models shared by several routers."""

from pydantic import BaseModel, ConfigDict, Field


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str = Field(validation_alias="public_id")  # the public id (step 33a)
    username: str
    display_name: str
    email: str | None
    role: str
    must_change_password: bool = False
