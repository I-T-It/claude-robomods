package main

import (
	"fmt"

	"github.com/google/uuid"
	"github.com/pkg/errors"
	"rsc.io/quote"
)

func main() {
	fmt.Println(uuid.NewString(), errors.New("x"), quote.Hello())
}
